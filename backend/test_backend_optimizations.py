import tempfile
import threading
import time
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image

from . import live_story, research_api
from .accounts_api import AuthRateLimiter, COOKIE, hash_token, router as accounts_router
from .catalog import Catalogue, HERO_LISTING, RUNTIME_INDEXES, STATUS_LABELS


class FakeCursor:
    def __init__(self, rows):
        self._rows = [dict(row) for row in rows]
        self.limit_calls = []
        self.skip_calls = []

    def sort(self, spec, direction=None):
        if isinstance(spec, str):
            spec = [(spec, direction or 1)]
        result = list(self._rows)
        for field, order in reversed(spec):
            result.sort(key=lambda item: (item.get(field) is None, item.get(field) or ''), reverse=(order == -1))
        clone = FakeCursor(result)
        clone.limit_calls = self.limit_calls
        clone.skip_calls = self.skip_calls
        return clone

    def skip(self, offset):
        self.skip_calls.append(offset)
        clone = FakeCursor(self._rows[offset:])
        clone.limit_calls = self.limit_calls
        clone.skip_calls = self.skip_calls
        return clone

    def limit(self, count):
        self.limit_calls.append(count)
        clone = FakeCursor(self._rows[:count])
        clone.limit_calls = self.limit_calls
        clone.skip_calls = self.skip_calls
        return clone

    def __iter__(self):
        return iter(self._rows)

    def __enter__(self):
        return iter(self._rows)

    def __exit__(self, exc_type, exc, tb):
        return False


def _matches(doc, predicate):
    for key, expected in (predicate or {}).items():
        if key == '$or':
            if not any(_matches(doc, branch) for branch in expected):
                return False
            continue
        actual = doc
        for part in key.split('.'):
            actual = actual.get(part) if isinstance(actual, dict) else None
        if isinstance(expected, dict):
            if '$in' in expected and actual not in expected['$in']:
                return False
            if '$nin' in expected and actual in expected['$nin']:
                return False
            if '$gt' in expected and not (actual is not None and actual > expected['$gt']):
                return False
            if '$type' in expected and expected['$type'] == 'string' and not isinstance(actual, str):
                return False
        elif isinstance(actual, list):
            if expected not in actual:
                return False
        elif actual != expected:
            return False
    return True


class FakeCollection:
    def __init__(self, docs=()):
        self.docs = [dict(doc) for doc in docs]
        self.find_calls = 0
        self.find_one_calls = 0
        self.count_calls = 0
        self.created_indexes = []
        self.last_cursor = None

    def create_index(self, keys, **kwargs):
        self.created_indexes.append((keys, kwargs))
        return kwargs.get('name') or str(keys)

    def find(self, predicate=None, _projection=None):
        self.find_calls += 1
        matched = [doc for doc in self.docs if _matches(doc, predicate)]
        self.last_cursor = FakeCursor(matched)
        return self.last_cursor

    def find_one(self, predicate=None, _projection=None, sort=None):
        self.find_one_calls += 1
        matched = [doc for doc in self.docs if _matches(doc, predicate)]
        if sort:
            matched = list(FakeCursor(matched).sort(sort))
        return dict(matched[0]) if matched else None

    def count_documents(self, predicate=None):
        self.count_calls += 1
        return sum(1 for doc in self.docs if _matches(doc, predicate))

    def distinct(self, field, predicate=None):
        values = []
        for doc in self.docs:
            if _matches(doc, predicate) and field in doc:
                val = doc[field]
                if val not in values:
                    values.append(val)
        return values

    def insert_one(self, doc):
        self.docs.append(dict(doc))


class FakeDB:
    def __init__(self, collections=None):
        self._collections = collections or {}

    def __getattr__(self, name):
        return self._collections.setdefault(name, FakeCollection())

    def __getitem__(self, name):
        return self._collections.setdefault(name, FakeCollection())


def _build_fixture_db():
    releases = FakeCollection([
        {'_id': 'rel_20261123', 'catalogue_as_of': '2026-11-23', 'run_ids': ['run_nov']},
    ])
    organisations = FakeCollection([
        {'_id': 'kirstens_zoo', 'name': "Kirsten's Zoo", 'website_url': 'https://kirstenszoo.com/'},
        {'_id': 'spca', 'name': '香港愛護動物協會', 'website_url': 'https://www.spca.org.hk/'},
    ])
    centres = FakeCollection([
        {'_id': 'centre_wanchai', 'name': '灣仔中心', 'organisation_id': 'spca',
         'public_address': '灣仔運盛街 5 號', 'source_url': 'https://www.spca.org.hk/centres'},
    ])
    listings = FakeCollection([
        {'_id': HERO_LISTING, 'organisation_id': 'kirstens_zoo', 'group_kind': 'single', 'identity_review': {}},
        {'_id': 'listing_spca_young', 'organisation_id': 'spca', 'group_kind': 'single', 'identity_review': {}},
        {'_id': 'listing_spca_senior', 'organisation_id': 'spca', 'group_kind': 'single', 'identity_review': {}},
    ])
    observations = FakeCollection([
        {
            '_id': 'obs_hero', 'listing_id': HERO_LISTING, 'organisation_id': 'kirstens_zoo',
            'run_id': 'run_nov', 'snapshot_date': '2026-11-23', 'visibility': 'seen',
            'name': 'Verity', 'species': 'cat', 'adoption_status': 'listed',
            'age_range_years': {'min': 2.0, 'max': 2.0}, 'breed_raw': 'Domestic Short Hair Mix',
            'sex': 'female', 'centre_id': None, 'identity_confidence': 'verified',
            'source_url': 'https://kirstenszoo.com/animals/verity/',
            'source_values_raw': {'age_raw': '2 years', 'description_excerpt': 'Gentle indoor cat rescued on 2025-11-23.'},
        },
        {
            '_id': 'obs_young', 'listing_id': 'listing_spca_young', 'organisation_id': 'spca',
            'run_id': 'run_nov', 'snapshot_date': '2026-11-23', 'visibility': 'seen',
            'name': 'Mochi', 'species': 'cat', 'adoption_status': 'listed',
            'age_range_years': {'min': 0.3, 'max': 0.5}, 'breed_raw': '唐貓混種',
            'sex': 'male', 'centre_id': 'centre_wanchai', 'identity_confidence': 'verified',
            'source_url': 'https://www.spca.org.hk/zh-hant/what-we-do/animals-for-adoption-details?code=101',
            'source_values_raw': {'age_raw': '4 個月', 'size_raw': '小型'},
        },
        {
            '_id': 'obs_senior', 'listing_id': 'listing_spca_senior', 'organisation_id': 'spca',
            'run_id': 'run_nov', 'snapshot_date': '2026-11-23', 'visibility': 'seen',
            'name': 'Bobo', 'species': 'dog', 'adoption_status': 'listed',
            'age_range_years': {'min': 8.0, 'max': 8.0}, 'breed_raw': '唐狗',
            'sex': 'male', 'centre_id': 'centre_wanchai', 'identity_confidence': 'verified',
            'source_url': 'https://www.spca.org.hk/zh-hant/what-we-do/animals-for-adoption-details?code=102',
            'source_values_raw': {'age_raw': '8 歲', 'size_raw': '中型'},
        },
    ])
    media = FakeCollection([
        {
            '_id': 'media_hero_1', 'observation_id': 'obs_hero', 'photo_order': 0, 'role': 'primary',
            'archive_relative_path': 'hk_shelter_catalog_2026-11-23/photos/kirstens_zoo/verity.jpg',
            'source_photo_url': 'https://kirstenszoo.com/wp-content/verity.jpg',
            'publisher_page_url': 'https://kirstenszoo.com/animals/verity/', 'sha256': 'abc123',
        },
    ])
    metrics = FakeCollection([
        {'_id': 'm1', 'publisher_id': 'hkscda', 'metric_code': 'adoptions', 'period_label': '2026-10',
         'species': 'cat', 'value': 12, 'source_url': 'https://hkscda.com/report'},
    ])
    return FakeDB({
        'releases': releases,
        'organisations': organisations,
        'centres': centres,
        'listings': listings,
        'observations': observations,
        'media': media,
        'metrics': metrics,
        'listing_members': FakeCollection(),
        'animals': FakeCollection(),
    })


class BackendOptimizationsTest(unittest.TestCase):
    def setUp(self):
        self.tmpdir = tempfile.TemporaryDirectory()
        self.archive_root = Path(self.tmpdir.name) / 'archive'
        self.data_dir = Path(self.tmpdir.name) / 'data'
        self.archive_root.mkdir(parents=True, exist_ok=True)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        (self.data_dir / 'centre_coordinates.json').write_text(
            '{"centre_wanchai": {"short_name": "灣仔", "district_name": "灣仔區", "longitude": 114.18, "latitude": 22.28}}',
            encoding='utf-8',
        )
        (self.data_dir / 'districts.geojson').write_text('{"type": "FeatureCollection", "features": []}', encoding='utf-8')
        self.fake_db = _build_fixture_db()
        self.account_db = FakeDB()

        client = MagicMock()
        client.__getitem__.side_effect = lambda name: self.account_db if 'account' in name else self.fake_db
        with patch('backend.catalog.MongoClient', return_value=client):
            self.catalogue = Catalogue('mongodb://127.0.0.1:27017', 'waiting_for_home_20261123', self.archive_root, self.data_dir)

    def tearDown(self):
        self.tmpdir.cleanup()

    def test_overview_hero_pets_refresh_when_archive_appears(self):
        with patch('backend.catalog.monotonic', return_value=100) as clock:
            empty = self.catalogue.overview()
            self.assertEqual(empty['hero_pets'], {'cat': None, 'dog': None})
            self.assertIsNone(empty['hero_waiting'])
            calls = self.fake_db.observations.find_calls
            self.assertEqual(self.catalogue.overview(), empty)
            self.assertEqual(self.fake_db.observations.find_calls, calls)

            photo = self.archive_root / self.fake_db.media.docs[0]['archive_relative_path']
            photo.parent.mkdir(parents=True)
            Image.new('RGB', (8, 8)).save(photo)
            clock.return_value += 60
            refreshed = self.catalogue.overview()
            self.assertEqual(refreshed['hero_pets']['cat']['id'], HERO_LISTING)
            self.assertIsNone(refreshed['hero_pets']['dog'])
            self.assertEqual(refreshed['hero_waiting'], refreshed['hero_pets']['cat'])
            self.assertEqual(empty['hero_pets'], {'cat': None, 'dog': None})

    def test_overview_selects_and_caches_named_listed_cat_and_dog_with_local_photos(self):
        cat_media = self.fake_db.media.docs[0]
        cat_photo = self.archive_root / cat_media['archive_relative_path']
        cat_photo.parent.mkdir(parents=True)
        Image.new('RGB', (8, 8)).save(cat_photo)
        dog_photo = cat_photo.with_name('bobo.jpg')
        Image.new('RGB', (8, 8)).save(dog_photo)
        self.fake_db.media.insert_one(dict(_id='dog_photo', observation_id='obs_senior', photo_order=0,
                                           archive_relative_path=dog_photo.relative_to(self.archive_root).as_posix()))

        dog = self.fake_db.observations.docs[2]
        for i in range(24):
            self.fake_db.observations.insert_one(dict(dog, _id=f'no_photo_{i}', name=f'A{i}'))
        self.fake_db.media.insert_one(dict(_id='missing', observation_id='no_photo_0',
                                           archive_relative_path='hk_shelter_catalog_2026-11-23/photos/missing.jpg'))
        for i, excluded in enumerate([{'name': ''}, {'name': '名稱未公佈'}, {'name': '  '},
                                      {'adoption_status': 'adopted'}, {'visibility': 'absent'}, {'run_id': 'old_run'}]):
            row = dict(dog, _id=f'excluded_{i}', name='A')
            row.update(excluded)
            self.fake_db.observations.insert_one(row)
            self.fake_db.media.insert_one(dict(cat_media, _id=f'excluded_photo_{i}', observation_id=row['_id']))

        # An earlier observation in the selected run follows newer records regardless of name.
        dog['snapshot_date'] = '2026-11-22'
        result = self.catalogue.overview()
        pets = result['hero_pets']
        self.assertEqual(set(pets), {'cat', 'dog'})
        self.assertEqual((pets['cat']['id'], pets['cat']['photo_url']), (HERO_LISTING, '/media/media_hero_1'))
        self.assertEqual((pets['dog']['id'], pets['dog']['photo_url']), ('listing_spca_senior', '/media/dog_photo'))
        self.assertEqual(result['hero_waiting'], pets['dog'])
        calls = (self.fake_db.observations.find_calls, self.fake_db.media.find_calls)
        self.assertEqual(self.catalogue.overview(), result)
        self.assertEqual((self.fake_db.observations.find_calls, self.fake_db.media.find_calls), calls)

    def test_snapshot_memoization_and_release_invalidation(self):
        first_overview = self.catalogue.overview()
        self.assertEqual(first_overview['latest_monthly_adoption'], {
            'period': '2026-10', 'month': 10, 'cat': 12, 'dog': None, 'total': 12, 'publisher': '香港拯救貓狗協會',
        })
        self.assertEqual(first_overview['wait_summary'], {
            'documented_count': 1, 'median_days': 365, 'over_1000_count': 0, 'max_days': 365, 'longest_name': 'Verity',
        })
        self.assertIsNone(first_overview['featured']['span_days'])
        obs_calls_after_first = self.fake_db.observations.count_calls
        find_calls = self.fake_db.observations.find_calls, self.fake_db.metrics.find_calls
        second_overview = self.catalogue.overview()
        self.assertEqual(first_overview, second_overview)
        self.assertEqual(self.fake_db.observations.count_calls, obs_calls_after_first)
        self.assertEqual((self.fake_db.observations.find_calls, self.fake_db.metrics.find_calls), find_calls)

        first_dash = self.catalogue.dashboard('cat', '')
        dash_find_calls = self.fake_db.observations.find_calls
        second_dash = self.catalogue.dashboard('cat', '')
        self.assertEqual(first_dash, second_dash)
        self.assertEqual(self.fake_db.observations.find_calls, dash_find_calls)

        # Missing detail returns None and is NOT cached
        self.assertIsNone(self.catalogue.detail('listing_nonexistent'))
        detail_calls = self.fake_db.observations.find_calls
        self.assertIsNone(self.catalogue.detail('listing_nonexistent'))
        self.assertGreater(self.fake_db.observations.find_calls, detail_calls)

        # Existing detail is memoized
        hero = self.catalogue.detail(HERO_LISTING)
        self.assertEqual(hero['name'], 'Verity')
        detail_hit_calls = self.fake_db.observations.find_calls
        self.assertEqual(self.catalogue.detail(HERO_LISTING)['name'], 'Verity')
        self.assertEqual(self.fake_db.observations.find_calls, detail_hit_calls)

        # Research endpoint memoizes via snapshot_memo
        research_app = research_api.router(self.catalogue)
        endpoint = next(route.endpoint for route in research_app.routes if getattr(route, 'path', '') == '/api/research')
        res_one = endpoint(species='', organisation_id='')
        research_calls = self.fake_db.observations.find_calls
        res_two = endpoint(species='', organisation_id='')
        self.assertEqual(res_one, res_two)
        self.assertEqual(self.fake_db.observations.find_calls, research_calls)

        # Updating release date invalidates _snapshot_cache when release cache expires
        self.fake_db.releases.docs[0] = {'_id': 'rel_20261201', 'catalogue_as_of': '2026-12-01', 'run_ids': ['run_nov']}
        self.catalogue._release_cache = (0.0, None)
        refreshed = self.catalogue.overview()
        self.assertEqual(refreshed['release_date'], '2026-12-01')
        self.assertGreater(self.fake_db.observations.count_calls, obs_calls_after_first)

    def test_dashboard_counts_all_statuses_by_species_without_changing_listing_filters(self):
        dog = self.fake_db.observations.docs[2]
        self.fake_db.organisations.insert_one(dict(_id='gallery', name='相冊'))
        self.fake_db.listings.insert_one(dict(_id='gallery_dog', organisation_id='gallery', group_kind='single'))
        filename = '4861b8_08b2dd74638443198df3ef2189fe4710_'
        entry = dict(dog, _id='album', listing_id='gallery_dog', organisation_id='gallery',
                     name=filename, adoption_status='unknown', centre_id=None)
        self.fake_db.observations.insert_one(entry)
        self.fake_db.observations.insert_one(dict(entry, _id='hidden', visibility='absent'))
        self.fake_db.observations.insert_one(dict(entry, _id='old', run_id='run_oct'))

        dashboard = self.catalogue.dashboard('dog', 'gallery', include_districts=False)
        self.assertEqual(dashboard['total'], 0)
        self.assertEqual({org['id']: (org['record_count'], org['listed_count'], org['unknown_count'])
                          for org in dashboard['organisations']},
                         {'spca': (1, 1, 0), 'gallery': (1, 0, 1), 'kirstens_zoo': (0, 0, 0)})
        calls = self.fake_db.observations.find_calls
        cats = self.catalogue.dashboard_organisations('cat')
        self.assertEqual(sum(org['record_count'] for org in cats), 2)
        self.assertEqual(self.fake_db.observations.find_calls, calls)

        page = self.catalogue.items('dog', 'gallery', 'all', '', 1, 10)
        self.assertEqual(page['total'], 1)
        self.assertEqual(set(page['organisations'][0]), {'id', 'name'})
        self.assertEqual(page['items'][0]['name'], '名稱未公佈')
        self.assertEqual(self.catalogue.detail('gallery_dog')['name'], '名稱未公佈')
        self.assertEqual(self.fake_db.observations.find_one({'_id': 'album'})['name'], filename)

    def test_dashboard_options_count_centres_without_listings_and_only_known_listed_ages(self):
        # Two centres share one point. A missing or invalid location does not count.
        centre = self.fake_db.centres.docs[0]
        for ident in ('shared', 'invalid', 'missing'):
            self.fake_db.centres.insert_one(dict(centre, _id=ident, organisation_id='kirstens_zoo'))
        (self.data_dir / 'centre_coordinates.json').write_text(
            '{"centre_wanchai":{"longitude":114.18,"latitude":22.28},'
            '"shared":{"longitude":114.18,"latitude":22.28},"invalid":{"longitude":114.18,"latitude":99}}',
            encoding='utf-8')
        hero, cat, dog = self.fake_db.observations.docs
        self.fake_db.listings.docs[1]['group_kind'] = 'pair'
        self.fake_db.observations.insert_one(dict(dog, _id='no_age', age_range_years={}))
        self.fake_db.observations.insert_one(dict(dog, _id='adopted', adoption_status='adopted'))
        self.fake_db.observations.insert_one(dict(hero, _id='unclassified', species='unknown'))

        selected = self.catalogue.dashboard('dog', 'kirstens_zoo', include_districts=False)
        self.assertEqual(selected['total'], 0)
        self.assertEqual(selected['map_coverage']['mapped_centres'], 1)
        self.assertEqual({org['id']: (org['mapped_centre_count'], org['known_age_count'], org['listed_count'])
                          for org in selected['organisations']},
                         {'kirstens_zoo': (1, 0, 0), 'spca': (1, 1, 2)})
        calls = self.fake_db.observations.find_calls, self.fake_db.centres.find_calls
        cats = self.catalogue.dashboard_organisations('cat')
        self.assertEqual({org['id']: org['known_age_count'] for org in cats}, {'kirstens_zoo': 1, 'spca': 0})
        self.assertEqual((self.fake_db.observations.find_calls, self.fake_db.centres.find_calls), calls)
        full = self.catalogue.dashboard('', '', include_districts=False)
        self.assertEqual(sum(org['mapped_centre_count'] for org in full['organisations']), 2)
        self.assertEqual(full['map_coverage']['map_points'], 1)
        self.assertEqual(sum(org['known_age_count'] for org in full['organisations']), 2)

    def test_listing_editions_are_opt_in_filtered_and_cached_separately(self):
        from . import server
        self.fake_db.releases.insert_one(dict(_id='oct', catalogue_as_of='2026-10-20', run_ids=['oct', 'carried']))
        self.fake_db.releases.docs[0]['run_ids'].append('carried')
        dog = self.fake_db.observations.docs[2]
        dog.update(run_id='carried', snapshot_date='2026-10-20')
        self.fake_db.listings.insert_one(dict(_id='old_dog', organisation_id='spca', group_kind='single'))
        older = dict(dog, _id='earlier', listing_id='old_dog', run_id='oct', adoption_status='unknown')
        self.fake_db.observations.insert_one(older)
        self.fake_db.observations.insert_one(dict(older, _id='hidden', visibility='absent'))
        self.fake_db.observations.insert_one(dict(older, _id='rabbit', species='rabbit'))
        with patch.object(server, 'catalogue', self.catalogue):
            client = TestClient(server.app, base_url='http://localhost')
            url = '/api/listings?species=dog&organisation_id=spca'
            normal = client.get(url).json()
            latest = client.get(url + '&edition=latest').json()
            versions = latest.pop('editions')
            self.assertEqual(normal, latest)
            self.assertEqual([(v['date'], v['total']) for v in versions], [('2026-11-23', 1), ('2026-10-20', 2)])
            self.assertEqual(versions[1]['statuses'][-1], dict(key='unknown', label='待核對', count=1))
            self.assertTrue(self.catalogue.detail(dog['listing_id'])['in_current_catalogue'])
            archive = url + '&edition=2026-10-20'
            old = client.get(archive + '&status=unknown&age_key=senior&centre_id=centre_wanchai').json()
            self.assertEqual((old['total'], old['release_date']), (1, '2026-10-20'))
            self.assertEqual(old['editions'], versions)
            self.assertEqual(self.catalogue.items('dog', 'spca', 'unknown', '', 1, 10, age_key='senior')['total'], 0)
            calls = self.fake_db.observations.find_calls
            more = client.get(archive + '&status=all&page_size=1&page=2').json()
            self.assertEqual(more['total'], 2)
            self.assertEqual(more['editions'], versions)
            self.assertEqual(self.fake_db.observations.find_calls, calls + 1)
            self.assertEqual(client.get(archive + '&status=unknown&q=Bobo').json()['editions'], versions)
            for key in STATUS_LABELS:
                self.assertEqual(client.get(archive + '&status=' + key).status_code, 200)
            self.assertEqual(client.get(url + '&edition=2023-01-01').status_code, 404)
            self.assertEqual(client.get(url + '&status=invalid').status_code, 422)
            no_dogs = client.get('/api/listings?species=dog&organisation_id=kirstens_zoo&edition=latest').json()
            self.assertEqual(no_dogs['editions'], [dict(date='2026-11-23', total=0, statuses=[])])

    def test_unclassified_species_are_separate_from_cat_and_dog_counts(self):
        from . import server
        self.fake_db.observations.docs[2].update(species='unknown', adoption_status='long_term')
        with patch.object(server, 'catalogue', self.catalogue):
            client = TestClient(server.app, base_url='http://localhost')
            url = '/api/listings?status=all&edition=latest'
            pets = client.get(url).json()
            self.assertEqual(pets['total'], 2)
            self.assertEqual(pets['editions'][0]['unclassified_count'], 1)
            self.assertEqual(self.catalogue.dashboard('', '')['total'], 2)
            self.assertNotIn('unclassified_count', client.get(url + '&species=cat').json()['editions'][0])
            results = client.get(url + '&species=unknown&age_key=senior').json()
            self.assertEqual([row['id'] for row in results['items']], ['listing_spca_senior'])
            self.assertEqual(client.get('/api/listings?species=unknown').status_code, 422)

    def test_archived_only_listing_retains_source_but_not_current_actions_or_wait(self):
        hero = self.fake_db.observations.docs[0]
        hero.update(run_id='oct', snapshot_date='2026-10-20')
        self.fake_db.releases.insert_one(dict(_id='oct', catalogue_as_of='2026-10-20', run_ids=['oct']))
        detail = self.catalogue.detail(HERO_LISTING)
        self.assertFalse(detail['in_current_catalogue'])
        self.assertEqual(detail['source_url'], hero['source_url'])
        self.assertEqual(detail['history'][0]['date'], hero['snapshot_date'])
        for key in ('official_action_url', 'wait_days', 'wait_days_min', 'wait_days_max'):
            self.assertIsNone(detail[key])
        gallery = self.catalogue.items('cat', 'kirstens_zoo', 'all', '', 1, 10, edition='2026-10-20')
        self.assertEqual([v['total'] for v in gallery['editions']], [0, 1])
        self.assertEqual(gallery['items'][0]['id'], HERO_LISTING)
        self.assertEqual(self.catalogue.items('cat', 'kirstens_zoo', 'all', '', 1, 10)['total'], 0)

    def test_research_counts_match_chart_eligibility_across_organisation_filters(self):
        hero, cat, dog = self.fake_db.observations.docs
        self.fake_db.releases.insert_one(dict(_id='oct', catalogue_as_of='2026-10-20', run_ids=['run_oct']))
        for obs in (hero, cat, dog):
            self.fake_db.observations.insert_one(dict(obs, _id='old_' + obs['_id'], run_id='run_oct',
                                                       snapshot_date='2026-10-20'))
        # One dated cat lacks a usable age. The dog is no longer listed but is a valid flow.
        cat.update(intake_at={'from': '2026-10-10', 'to': '2026-10-10'}, age_range_years={})
        dog['adoption_status'] = 'adopted'
        client = TestClient(research_api.router(self.catalogue))
        selected = client.get('/api/research?include_filters=true&organisation_id=spca').json()
        self.assertEqual(selected['waiting']['valid_count'], 0)
        self.assertEqual(selected['waiting']['missing_age'], 1)
        self.assertEqual(selected['flow']['included_count'], 2)
        self.assertEqual({org['id']: (org['record_count'], org['listed_count'], org['waiting_count'], org['flow_count'])
                          for org in selected['organisations']}, {'spca': (2, 1, 0, 2), 'kirstens_zoo': (1, 1, 1, 1)})
        calls = self.fake_db.observations.find_calls
        full = client.get('/api/research?include_filters=true').json()
        self.assertEqual(full['organisations'], selected['organisations'])
        self.assertEqual(full['flow']['included_count'], 3)
        self.assertEqual(full['waiting']['valid_count'], 1)
        self.assertEqual(set(client.get('/api/research').json()), {'waiting', 'flow'})
        self.assertEqual(self.fake_db.observations.find_calls, calls)
        dogs = client.get('/api/research?include_filters=true&species=dog').json()
        self.assertEqual(sum(org['flow_count'] for org in dogs['organisations']), 1)
        self.assertEqual(sum(org['waiting_count'] for org in dogs['organisations']), 0)

    def test_overview_prefers_complete_month_and_counts_only_current_listed_waits(self):
        metric = self.fake_db.metrics.docs[0]
        for month, species, value in [('2026-09', 'cat', 0), ('2026-09', 'dog', 5), ('2026-11', 'dog', None)]:
            self.fake_db.metrics.insert_one(dict(metric, period_label=month, species=species, value=value))

        hero, cat, dog = self.fake_db.observations.docs
        for obs in (cat, dog):
            start = (datetime.fromisoformat(obs['snapshot_date']).date() - timedelta(days=1000)).isoformat()
            obs['intake_at'] = {'from': start, 'to': start}
        self.fake_db.observations.insert_one(dict(hero, _id='previous', run_id='run_oct', snapshot_date='2026-10-20'))
        self.fake_db.observations.insert_one(dict(dog, _id='adopted', listing_id='not_listed', adoption_status='adopted'))

        overview = self.catalogue.overview()
        self.assertEqual(overview['latest_monthly_adoption'], {
            'period': '2026-09', 'month': 9, 'cat': 0, 'dog': 5, 'total': 5, 'publisher': '香港拯救貓狗協會',
        })
        # The two longest waits tie; Bobo's listing ID precedes Mochi's.
        self.assertEqual(overview['wait_summary'], {
            'documented_count': 3, 'median_days': 1000, 'over_1000_count': 2, 'max_days': 1000, 'longest_name': 'Bobo',
        })
        self.assertEqual(overview['featured']['span_days'], 34)

    def test_overview_handles_missing_dates_and_unreported_months(self):
        self.fake_db.observations.docs[0]['source_values_raw'] = {}
        self.fake_db.metrics.docs[0]['value'] = None
        overview = self.catalogue.overview()
        self.assertIsNone(overview['latest_monthly_adoption'])
        self.assertIsNone(overview['wait_summary'])

    def test_media_file_positive_only_cache_and_path_traversal_guard(self):
        # Before photo pack is unpacked, None is returned and NOT cached
        self.assertFalse(self.catalogue.has_photo_archive())
        self.assertIsNone(self.catalogue.media_file('media_hero_1'))
        self.assertEqual(self.fake_db.media.find_one_calls, 1)

        # Unpack photo file later without restarting Catalogue
        photo_file = self.archive_root / 'hk_shelter_catalog_2026-11-23' / 'photos' / 'kirstens_zoo' / 'verity.jpg'
        photo_file.parent.mkdir(parents=True, exist_ok=True)
        photo_file.write_bytes(b'\xff\xd8\xff\xe0fakejpeg')
        self.catalogue._photo_archive_state = (0.0, False)

        self.assertTrue(self.catalogue.has_photo_archive())
        resolved = self.catalogue.media_file('media_hero_1')
        self.assertEqual(resolved, photo_file.resolve())
        self.assertEqual(self.fake_db.media.find_one_calls, 2)

        # Subsequent lookups hit memory with zero DB queries
        self.assertEqual(self.catalogue.media_file('media_hero_1'), photo_file.resolve())
        self.assertEqual(self.fake_db.media.find_one_calls, 2)

        # Path traversal and disallowed pack names are rejected
        traversal = {'archive_relative_path': 'hk_shelter_catalog_2026-11-23/photos/../../secret.jpg'}
        bad_pack = {'archive_relative_path': 'untrusted_pack/photos/verity.jpg'}
        bad_ext = {'archive_relative_path': 'hk_shelter_catalog_2026-11-23/photos/kirstens_zoo/notes.txt'}
        self.assertIsNone(self.catalogue.media_path(traversal))
        self.assertIsNone(self.catalogue.media_path(bad_pack))
        self.assertIsNone(self.catalogue.media_path(bad_ext))

    def test_age_band_pagination_and_matches_limit_optimization(self):
        young_page = self.catalogue.items('', '', 'listed', '', 1, 1, age_key='young')
        self.assertEqual(young_page['total'], 1)
        self.assertEqual([item['id'] for item in young_page['items']], ['listing_spca_young'])
        self.assertEqual(self.fake_db.observations.last_cursor.limit_calls, [1])

        # Verify /api/account/matches uses count_documents + limit(8) when preferredSize == 'either'
        token = 'a' * 64
        self.account_db.users.insert_one({
            '_id': 'u1', 'display_name': 'Tester', 'provider': 'local',
            'questionnaire': {'answers': {'preferredSpecies': 'either', 'preferredSize': 'either'}, 'score': 90},
        })
        self.account_db.sessions.insert_one({
            '_id': hash_token(token), 'user_id': 'u1', 'expires_at': datetime.now(timezone.utc) + timedelta(hours=2),
        })
        acc_router = accounts_router(self.catalogue)
        matches_fn = next(route.endpoint for route in acc_router.routes if getattr(route, 'path', '') == '/api/account/matches')
        req = MagicMock()
        req.cookies = {COOKIE: token}
        before_counts = self.fake_db.observations.count_calls
        payload = matches_fn(req)
        self.assertEqual(payload['total'], 3)
        self.assertEqual(len(payload['items']), 3)
        self.assertGreater(self.fake_db.observations.count_calls, before_counts)
        self.assertEqual(self.fake_db.observations.last_cursor.limit_calls, [8])

    def test_home_swipe_start_matches_first_page_and_is_memoized(self):
        from . import server
        with patch.object(server, 'catalogue', self.catalogue):
            client = TestClient(server.app, base_url='http://localhost')
            original = client.get('/api/overview').json()
            self.assertNotIn('swipe_start', original)
            response = client.get('/api/overview?include_swipe_start=true').json()
            calls = self.fake_db.observations.find_calls
            self.assertEqual(client.get('/api/overview?include_swipe_start=true').json(), response)
            self.assertEqual(self.fake_db.observations.find_calls, calls)
            first = response.pop('swipe_start')
            self.assertEqual(response, original)
            self.assertEqual(client.get('/api/overview').json(), original)
            page = client.get('/api/listings?page_size=14&include_previews=true').json()
            self.assertEqual(first, {'items': page['items'][:2], 'total': page['total'],
                                     'release_date': page['release_date']})

    def test_list_preview_is_opt_in_and_preserves_card_and_source(self):
        from . import server
        photo = self.archive_root / self.fake_db.media.docs[0]['archive_relative_path']
        photo.parent.mkdir(parents=True, exist_ok=True)
        Image.new('RGB', (640, 480), '#833320').save(photo)
        with patch.object(server, 'catalogue', self.catalogue):
            client = TestClient(server.app, base_url='http://localhost')
            plain = client.get('/api/listings').json()
            bundled = client.get('/api/listings?include_previews=true').json()
            with patch('backend.catalog.MAX_INLINE_CARDS', 0):
                self.assertEqual(client.get('/api/listings?include_previews=true').json(), plain)
        self.assertEqual(len(bundled['items']), 3)
        for card in bundled['items']:
            if card['id'] == HERO_LISTING:
                self.assertTrue(card.pop('preview_data_url').startswith('data:image/webp;base64,'))
            else:
                self.assertNotIn('preview_data_url', card)
        self.assertEqual(bundled, plain)

    def test_runtime_and_restore_indexes_cover_hot_queries(self):
        self.catalogue.ensure_indexes()
        obs_index_names = {kwargs.get('name') for _, kwargs in self.fake_db.observations.created_indexes}
        self.assertTrue({
            'by_browse_sort', 'by_centre_browse', 'by_org_browse', 'by_listing_timeline', 'by_snapshot_flow',
        }.issubset(obs_index_names))
        rel_index_names = {kwargs.get('name') for _, kwargs in self.fake_db.releases.created_indexes}
        self.assertIn('by_release_date', rel_index_names)

        from tools.mongo_support import INDEXES
        restore_obs_names = {entry['name'] for entry in INDEXES['observations']}
        for _, name in RUNTIME_INDEXES['observations']:
            self.assertIn(name, restore_obs_names)
        self.assertEqual(INDEXES['releases'][0]['name'], 'by_release_date')

        acc_router = accounts_router(self.catalogue)
        acc_router.ensure_indexes()
        session_fields = [keys for keys, _ in self.account_db.sessions.created_indexes]
        self.assertIn('user_id', session_fields)

    def test_live_story_singleflight_deduplicates_concurrent_fetches(self):
        live_story.retrieve.cache_clear()
        url = 'https://kirstenszoo.com/animals/verity/'
        call_count = 0
        count_lock = threading.Lock()
        barrier = threading.Barrier(6)

        def fake_fetch(org, target_url, name):
            nonlocal call_count
            with count_lock:
                call_count += 1
            time.sleep(0.05)
            return (['Verity loves sunny windowsills.'], '2026-11-23T00:00:00+00:00')

        results = [None] * 6

        def worker(idx):
            barrier.wait(timeout=2.0)
            results[idx] = live_story.retrieve('kirstens_zoo', url, 'Verity', 999999)

        with patch.object(live_story, '_fetch_live_page', side_effect=fake_fetch):
            threads = [threading.Thread(target=worker, args=(i,)) for i in range(6)]
            for t in threads:
                t.start()
            for t in threads:
                t.join(timeout=3.0)

        self.assertEqual(call_count, 1)
        for item in results:
            self.assertEqual(item[0], ['Verity loves sunny windowsills.'])
        live_story.retrieve.cache_clear()

    def test_auth_rate_limiter_enforces_ip_and_releases_valid_login(self):
        limiter = AuthRateLimiter(per_ip=3, total=5, window=60.0)
        t1 = limiter.acquire('203.0.113.10')
        limiter.acquire('203.0.113.10')
        limiter.acquire('203.0.113.10')
        with self.assertRaises(HTTPException) as ctx:
            limiter.acquire('203.0.113.10')
        self.assertEqual(ctx.exception.status_code, 429)
        self.assertEqual(ctx.exception.headers.get('Retry-After'), '60')

        # Releasing slot after successful login frees capacity for that IP
        limiter.release(t1)
        limiter.acquire('203.0.113.10')

        # Global cap still protects across multiple IPs
        limiter.acquire('203.0.113.11')
        limiter.acquire('203.0.113.12')
        with self.assertRaises(HTTPException) as global_ctx:
            limiter.acquire('203.0.113.13')
        self.assertEqual(global_ctx.exception.status_code, 429)

    def test_http_cache_headers_etag_304_and_gzip_threshold(self):
        from . import server

        gzip_mw = next((m for m in server.app.user_middleware if m.cls.__name__ == 'GZipMiddleware'), None)
        self.assertIsNotNone(gzip_mw)
        self.assertEqual(gzip_mw.options.get('minimum_size') if hasattr(gzip_mw, 'options') else gzip_mw.kwargs.get('minimum_size'), 500)

        large_overview = {
            'release_date': '2026-11-23',
            'counts': {'cat': 120, 'dog': 240},
            'total_listed': 360,
            'organisation_count': 47,
            'centre_count': 14,
            'hero_waiting': {'id': HERO_LISTING, 'name': 'Verity', 'summary': '溫馴親人的待領養貓咪 ' * 35},
            'featured': None,
        }
        story_payload = {'source': 'snapshot', 'has_narrative': True, 'paragraphs': ['救援紀錄段落 ' * 30], 'can_refresh': True}

        with (
            patch.object(server.catalogue, 'release_tag', return_value=('2026-11-23', True)),
            patch.object(server.catalogue, 'overview', return_value=large_overview) as mock_overview,
            patch.object(server.catalogue, 'story', return_value=story_payload),
        ):
            client = TestClient(server.app, base_url='http://localhost')

            # Versioned static asset gets 1-year immutable Cache-Control
            static_v = client.get('/static/dom.js?v=29')
            self.assertEqual(static_v.status_code, 200)
            self.assertEqual(static_v.headers.get('cache-control'), 'public, max-age=31536000, immutable')

            # Unversioned static asset gets default 1-hour Cache-Control
            static_plain = client.get('/static/dom.js')
            self.assertEqual(static_plain.status_code, 200)
            self.assertEqual(static_plain.headers.get('cache-control'), 'public, max-age=3600')

            # Snapshot GET endpoint gets ETag, stale-while-revalidate Cache-Control, and GZip (>500B)
            res = client.get('/api/overview', headers={'Accept-Encoding': 'gzip'})
            self.assertEqual(res.status_code, 200)
            etag = res.headers.get('etag')
            self.assertTrue(etag and etag.startswith('W/"'))
            self.assertEqual(res.headers.get('cache-control'), 'public, max-age=300, stale-while-revalidate=3600')
            self.assertEqual(res.headers.get('content-encoding'), 'gzip')
            self.assertEqual(mock_overview.call_count, 1)

            # Conditional request with matching If-None-Match short-circuits with 304 and zero DB/handler work
            not_modified = client.get('/api/overview', headers={'If-None-Match': etag})
            self.assertEqual(not_modified.status_code, 304)
            self.assertEqual(not_modified.content, b'')
            self.assertEqual(not_modified.headers.get('etag'), etag)
            self.assertEqual(mock_overview.call_count, 1)

            repeated = client.get('/api/overview?scope=cat&scope=dog')
            same_scope = client.get('/api/overview?scope=dog', headers={'If-None-Match': repeated.headers['etag']})
            other_scope = client.get('/api/overview?scope=dog&scope=cat',
                                     headers={'If-None-Match': repeated.headers['etag']})
            self.assertEqual(same_scope.status_code, 304)
            self.assertEqual(other_scope.status_code, 200)

            # Story without refresh is cacheable; story with refresh=true is no-store without ETag
            cached_story = client.get(f'/api/listings/{HERO_LISTING}/story')
            self.assertEqual(cached_story.status_code, 200)
            self.assertIn('stale-while-revalidate=3600', cached_story.headers.get('cache-control', ''))
            self.assertTrue(cached_story.headers.get('etag'))

            for enabled in ('true', 't', 'y'):
                live_refresh = client.get(f'/api/listings/{HERO_LISTING}/story?refresh={enabled}')
                self.assertEqual(live_refresh.status_code, 200)
                self.assertEqual(live_refresh.headers.get('cache-control'), 'no-store')
                self.assertIsNone(live_refresh.headers.get('etag'))

            # Account and maps-config endpoints remain strictly no-store
            acc_res = client.get('/api/account')
            self.assertEqual(acc_res.headers.get('cache-control'), 'no-store')
            maps_res = client.get('/api/maps-config')
            self.assertEqual(maps_res.headers.get('cache-control'), 'no-store')


if __name__ == '__main__':
    unittest.main()
