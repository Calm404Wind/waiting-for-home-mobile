import json
import re
from collections import Counter, OrderedDict, defaultdict
from datetime import date
from functools import lru_cache
from itertools import islice
from math import isfinite
from pathlib import Path
from statistics import median
from threading import RLock
from time import monotonic
from urllib.parse import urlsplit

from pymongo import MongoClient

from .live_story import allowed as can_refresh_story, refresh_story
from .previews import inline_photo_url
from .stories import clean, snapshot_story
from .waiting import iso, waiting_fields


STATUS_LABELS = {
    'listed': '官網列為待領養', 'foster_option': '可申請領養或暫養', 'trial': '申請中／試領養',
    'in_care': '在院／可探訪', 'long_term': '助養／長期照顧', 'fostered': '暫養中',
    'memorial': '已離世', 'ambassador': '親善大使', 'adopted': '官網列為已領養', 'unknown': '待核對',
}
AGE_LABELS = {'young': '幼年 · 未滿 1 歲', 'adult': '成年 · 1 至未滿 7 歲', 'senior': '高齡 · 7 歲或以上',
              'group': '成對／多隻', 'unknown': '年齡未明或跨組'}
SPECIES = ['cat', 'dog']
ARCHIVE_SPECIES = [*SPECIES, 'unknown']
HERO_LISTING = 'listing_kirstens_zoo_c604ca5964538d'
DISTRICT_SOURCE = 'https://data.gov.hk/tc-data/dataset/hk-had-json1-hong-kong-administrative-boundaries'
PHOTO_EXTENSIONS = {'.avif', '.gif', '.jpeg', '.jpg', '.png', '.webp'}
MAX_INLINE_CARDS = 14
PHOTO_PACKS = {'hk_shelter_catalog_2026-10-20', 'hk_shelter_catalog_2026-11-23'}
OBS = {'_id': 1, 'listing_id': 1, 'organisation_id': 1, 'snapshot_date': 1, 'name': 1, 'species': 1,
       'adoption_status': 1, 'status_raw': 1, 'age_range_years': 1, 'birth_date_evidence': 1,
       'source_values_raw.age_raw': 1, 'source_values_raw.description_excerpt': 1, 'breed_raw': 1,
       'sex': 1, 'centre_id': 1, 'source_url': 1}
WAIT_OBS = {
    '_id': 1, 'listing_id': 1, 'organisation_id': 1, 'name': 1, 'snapshot_date': 1,
    'source_url': 1, 'birth_date_evidence': 1, 'eligible_at': 1, 'intake_at': 1,
    'source_values_raw.source_fields': 1, 'source_values_raw.description_excerpt': 1,
    'source_values_raw.origin_raw': 1, 'source_values_raw.health_raw': 1,
}
MEDIA = {'_id': 1, 'observation_id': 1, 'photo_order': 1, 'role': 1, 'archive_relative_path': 1,
         'source_photo_url': 1, 'publisher_page_url': 1, 'sha256': 1}

RELEASE_CACHE_TTL = 5.0
MEDIA_CACHE_LIMIT = 8192
SNAPSHOT_CACHE_LIMIT = 256

RUNTIME_INDEXES = {
    'observations': [
        ([('visibility', 1), ('adoption_status', 1), ('species', 1), ('snapshot_date', -1), ('name', 1), ('_id', 1)], 'by_browse_sort'),
        ([('centre_id', 1), ('visibility', 1), ('adoption_status', 1), ('snapshot_date', -1), ('name', 1), ('_id', 1)], 'by_centre_browse'),
        ([('organisation_id', 1), ('visibility', 1), ('adoption_status', 1), ('snapshot_date', -1), ('name', 1), ('_id', 1)], 'by_org_browse'),
        ([('listing_id', 1), ('snapshot_date', -1), ('_id', -1)], 'by_listing_timeline'),
        ([('snapshot_date', 1), ('visibility', 1), ('species', 1), ('organisation_id', 1)], 'by_snapshot_flow'),
    ],
    'releases': [
        ([('catalogue_as_of', -1)], 'by_release_date'),
    ],
}


def http_url(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = urlsplit(value)
    except ValueError:
        return None
    return value if parsed.scheme in {'http', 'https'} and parsed.netloc else None


def public_contact_url(org):
    official_types = {'機構官網', '机构官网', '機構中心官網', '机构中心官网'}
    contacts = [row for row in org.get('public_contacts', [])
                if row.get('source_type') in official_types and http_url(row.get('source_url'))]
    if not contacts:
        return http_url(org.get('website_url'))
    # Both date-only and timestamp labels describe the same observation day.
    # On that day retain the catalogue's first general contact ahead of a centre-specific entry.
    def priority(row):
        day = max((stamp[:10] for stamp in (row.get('observed_at_raw') or [])), default='')
        return day, row['source_type'] in {'機構官網', '机构官网'}
    return max(contacts, key=priority)['source_url']


def latest_monthly_adoption(timeline):
    latest = None
    for row in reversed(timeline):
        counts = {}
        for species in SPECIES:
            count = row.get(species)
            if isinstance(count, (int, float)) and not isinstance(count, bool) and isfinite(count) and count >= 0:
                counts[species] = count
        if not counts:
            continue
        complete = len(counts) == len(SPECIES)
        if complete or latest is None:
            latest = dict(period=row['period'], month=int(row['period'][5:7]), publisher='香港拯救貓狗協會',
                          cat=counts.get('cat'), dog=counts.get('dog'), total=sum(counts.values()))
        if complete:
            break
    return latest


def wait_summary(observations):
    waits = []
    for obs in observations:
        days = waiting_fields(obs)['wait_days']
        if days is not None:
            waits.append((days, obs['listing_id'], obs.get('name')))
    if not waits:
        return None
    waits.sort(key=lambda row: (-row[0], row[1]))
    days_list = [row[0] for row in waits]
    return dict(documented_count=len(waits), median_days=int(round(median(days_list))),
                over_1000_count=sum(days >= 1000 for days in days_list),
                max_days=waits[0][0], longest_name=waits[0][2] or None)


def date_label(raw, fallback):
    if raw and len(raw) > 19 and raw[10] == 'T' and raw.endswith('+08:00'):
        return f'{raw[:10]} {raw[11:16]}（香港）'
    return fallback


def has_coordinates(centre):
    lng, lat = centre.get('longitude'), centre.get('latitude')
    return (type(lng) in (int, float) and -180 <= lng <= 180
            and type(lat) in (int, float) and -90 <= lat <= 90)


def age_value(obs, listing):
    if listing.get('group_kind') in {'group_or_pair', 'pair'}:
        return 'group', '成對／多隻'
    duration = obs.get('age_range_years') or {}
    low, high = duration.get('min'), duration.get('max')
    if low is None or high is None:
        birth = obs.get('birth_date_evidence') or {}
        if birth.get('from') and birth.get('to'):
            snapshot = date.fromisoformat(obs['snapshot_date'])
            low = (snapshot - date.fromisoformat(birth['to'])).days / 365.2425
            high = (snapshot - date.fromisoformat(birth['from'])).days / 365.2425
            if high >= 0:
                low = max(0, low)
    original = (obs.get('source_values_raw') or {}).get('age_raw')
    if low is None or high is None or not (0 <= low <= high <= 40):
        return 'unknown', original or '年齡未明'
    classify = lambda amount: 'young' if amount < 1 else 'adult' if amount < 7 else 'senior'
    band = classify(low) if classify(low) == classify(high) else 'unknown'
    if original:
        return band, original
    if high < 1:
        first, last, unit = int(low * 12), int(high * 12), '個月'
    else:
        first, last, unit = int(low), int(high), '歲'
    if not first and not last and unit == '個月':
        label = '不足 1 個月'
    else:
        label = f'約 {first} {unit}' if first == last else f'約 {first}–{last} {unit}'
    return band, label


class Catalogue:
    def __init__(self, uri, database, archive_root, data_dir):
        self.client = MongoClient(uri, serverSelectionTimeoutMS=2300)
        self.db = self.client[database]
        self.archive_root = archive_root.resolve()
        self.data_dir = data_dir
        self._lock = RLock()
        self._release_cache = (0.0, None)
        self._release_version = None
        self._photo_archive_state = (0.0, False)
        self._snapshot_cache = OrderedDict()
        self._validated_rel_paths = OrderedDict()
        self._media_id_paths = OrderedDict()

    def _lru_get(self, store, key):
        with self._lock:
            if key not in store:
                return None
            store.move_to_end(key)
            return store[key]

    def _lru_put(self, store, key, value, limit):
        with self._lock:
            if key in store:
                store.move_to_end(key)
            store[key] = value
            while len(store) > limit:
                store.popitem(last=False)
            return value

    def ensure_indexes(self):
        for collection, specs in RUNTIME_INDEXES.items():
            target = self.db[collection]
            for keys, name in specs:
                target.create_index(keys, name=name)

    def has_photo_archive(self):
        now = monotonic()
        with self._lock:
            expires_at, present = self._photo_archive_state
            if present or now < expires_at:
                return present
        present = any((self.archive_root / pack / 'photos').is_dir() for pack in PHOTO_PACKS)
        with self._lock:
            self._photo_archive_state = (now + RELEASE_CACHE_TTL, present)
        return present

    def release(self):
        now = monotonic()
        with self._lock:
            expires_at, cached = self._release_cache
            if cached is not None and now < expires_at:
                return cached
        release = self.db.releases.find_one(sort=[('catalogue_as_of', -1)])
        if not release:
            raise LookupError('找不到已匯入的領養資料版本。')
        version = (release.get('catalogue_as_of'), tuple(release.get('run_ids') or ()))
        with self._lock:
            if self._release_version is not None and self._release_version != version:
                self._snapshot_cache.clear()
            self._release_version = version
            self._release_cache = (now + RELEASE_CACHE_TTL, release)
        return release

    def release_tag(self):
        release = self.release()
        return release['catalogue_as_of'], self.has_photo_archive()

    def snapshot_memo(self, key, builder, *, depends_on_photos=True, release=None):
        if release is None:
            release = self.release()
        version = (release.get('catalogue_as_of'), tuple(release.get('run_ids') or ()))
        full_key = (version, self.has_photo_archive() if depends_on_photos else None, key)
        cached = self._lru_get(self._snapshot_cache, full_key)
        if cached is not None:
            return cached
        computed = builder(release)
        return self._lru_put(self._snapshot_cache, full_key, computed, SNAPSHOT_CACHE_LIMIT)

    def query_filter(self, release, species='', organisation_id='', status='listed', q='', centre_id=''):
        predicate = {'run_id': {'$in': release['run_ids']}, 'species': species or {'$in': SPECIES}, 'visibility': 'seen'}
        if organisation_id:
            predicate['organisation_id'] = organisation_id
        if centre_id:
            predicate['centre_id'] = centre_id
        if status != 'all':
            predicate['adoption_status'] = status
        if q.strip():
            pattern = {'$regex': re.escape(q.strip()), '$options': 'i'}
            term = q.strip().casefold()
            geography = self.geography('centre_coordinates.json') or {}
            centres = set(self.db.centres.distinct('_id', {'name': pattern}))
            centres.update(ident for ident, coord in geography.items()
                           if any(term in (coord.get(field) or '').casefold() for field in ('short_name', 'district_name')))
            orgs = self.db.organisations.distinct('_id', {'name': pattern})
            exact_id = {'$regex': '^' + re.escape(q.strip()) + '$', '$options': 'i'}
            predicate['$or'] = [{'name': pattern}, {'legacy_record_id': exact_id}, {'centre_id': {'$in': list(centres)}},
                                {'organisation_id': {'$in': orgs}}]
        return predicate

    def media_path(self, media):
        stored = (media or {}).get('archive_relative_path')
        if not stored or not isinstance(stored, str):
            return None
        cached = self._lru_get(self._validated_rel_paths, stored)
        if cached is not None:
            return cached
        root = self.archive_root
        relative = Path(stored)
        if relative.is_absolute() or len(relative.parts) < 3 or relative.parts[1] != 'photos':
            return None
        if relative.parts[0] not in PHOTO_PACKS:
            return None
        allowed = (root / relative.parts[0] / 'photos').resolve()
        path = (root / relative).resolve()
        if not path.is_relative_to(allowed) or path.suffix.lower() not in PHOTO_EXTENSIONS or not path.is_file():
            return None
        return self._lru_put(self._validated_rel_paths, stored, path, MEDIA_CACHE_LIMIT)

    def media_file(self, media_id):
        if not isinstance(media_id, str) or not media_id:
            return None
        cached = self._lru_get(self._media_id_paths, media_id)
        if cached is not None:
            return cached
        doc = self.db.media.find_one({'_id': media_id}, MEDIA)
        file_path = self.media_path(doc)
        if file_path is not None:
            self._lru_put(self._media_id_paths, media_id, file_path, MEDIA_CACHE_LIMIT)
        return file_path

    def photo_map(self, ids):
        grouped = defaultdict(list)
        if ids:
            rows = self.db.media.find({'observation_id': {'$in': list(ids)}}, MEDIA).sort([('photo_order', 1), ('_id', 1)])
            for photo in rows:
                grouped[photo['observation_id']].append(photo)
        return grouped

    def photos(self, media, max_photos=None, *, include_preview=False):
        result, locations = [], set()
        for photo in sorted(media, key=lambda row: (row.get('role') != 'primary', row.get('photo_order', 0))):
            key = photo.get('sha256') or photo.get('archive_relative_path') or photo.get('source_photo_url')
            if key in locations:
                continue
            path = self.media_path(photo)
            if path is None:
                continue
            locations.add(key)
            entry = dict(url='/media/' + photo['_id'], source_url=http_url(photo.get('source_photo_url')),
                         publisher_url=http_url(photo.get('publisher_page_url')), sha256=photo.get('sha256'))
            if include_preview and (preview := inline_photo_url(path)):
                entry['preview_data_url'] = preview
            result.append(entry)
            if max_photos and len(result) >= max_photos:
                break
        return result

    def references(self, docs):
        listing_ids = list({obs['listing_id'] for obs in docs})
        organisation_ids = list({obs['organisation_id'] for obs in docs})
        listings = {row['_id']: row for row in self.db.listings.find({'_id': {'$in': listing_ids}}, {'group_kind': 1, 'identity_review': 1})}
        orgs = {row['_id']: row for row in self.db.organisations.find({'_id': {'$in': organisation_ids}})}
        centre_ids = list({obs['centre_id'] for obs in docs if obs.get('centre_id')})
        centres = {row['_id']: row['name'] for row in self.db.centres.find({'_id': {'$in': centre_ids}}, {'name': 1})}
        return listings, orgs, centres

    def card(self, obs, refs, media=None, *, include_preview=False):
        listings, orgs, centres = refs
        age_key, age_label = age_value(obs, listings[obs['listing_id']])
        primary = self.photos(media, 1, include_preview=include_preview) if media else []
        state = obs['adoption_status']
        centre_id = obs.get('centre_id')
        coord = (self.geography('centre_coordinates.json') or {}).get(centre_id, {})
        name = obs.get('name') or '名稱未公佈'
        if re.fullmatch(r'[0-9a-f]{6}_[0-9a-f]{32}_', name):
            name = '名稱未公佈'
        card = dict(id=obs['listing_id'], name=name, species=obs['species'], age_label=age_label,
                    age_key=age_key, organisation=orgs[obs['organisation_id']]['name'], organisation_id=obs['organisation_id'],
                    status=state, status_label=STATUS_LABELS[state], photo_url=primary[0]['url'] if primary else None,
                    centre_id=centre_id, centre_name=centres.get(centre_id), district=coord.get('district_name'),
                    sex_key=obs.get('sex') if obs.get('sex') in {'male', 'female'} else None,
                    breed=obs.get('breed_raw'), description=clean((obs.get('source_values_raw') or {}).get('description_excerpt')) or None,
                    source_url=http_url(obs.get('source_url')), snapshot_date=obs['snapshot_date'])
        if primary and 'preview_data_url' in primary[0]:
            card['preview_data_url'] = primary[0]['preview_data_url']
        return card

    def _age_index(self, release):
        def build(rel):
            projection = {'_id': 1, 'listing_id': 1, 'snapshot_date': 1, 'age_range_years': 1,
                          'organisation_id': 1, 'species': 1, 'adoption_status': 1,
                          'birth_date_evidence': 1, 'source_values_raw.age_raw': 1}
            predicate = self.query_filter(rel, status='all', species={'$in': ARCHIVE_SPECIES})
            rows = list(self.db.observations.find(predicate, projection))
            listing_ids = list({row['listing_id'] for row in rows})
            listings = {row['_id']: row for row in self.db.listings.find({'_id': {'$in': listing_ids}}, {'group_kind': 1})}
            by_band = defaultdict(list)
            known = Counter()
            for obs in rows:
                band, _ = age_value(obs, listings.get(obs['listing_id'], {}))
                by_band[band].append(obs['_id'])
                if (band in {'young', 'adult', 'senior'} and obs['adoption_status'] == 'listed'
                        and obs['species'] in SPECIES):
                    known[obs['species'], obs['organisation_id']] += 1
                    known['', obs['organisation_id']] += 1
            return dict(by_band), known

        return self.snapshot_memo(('age_bands',), build, depends_on_photos=False, release=release)

    def _edition_counts(self, release):
        # A release can retain another month's runs. Count its actual members,
        # not observations whose date happens to match the release date.
        def build(rel):
            totals = defaultdict(Counter)
            fields = {'_id': 0, 'organisation_id': 1, 'species': 1, 'adoption_status': 1}
            predicate = self.query_filter(rel, status='all', species={'$in': ARCHIVE_SPECIES})
            for row in self.db.observations.find(predicate, fields):
                # Unclassified records can be inspected separately, but never
                # enter the combined cat/dog denominator or the charts.
                kinds = ('', row['species']) if row['species'] in SPECIES else (row['species'],)
                for kind in kinds:
                    for org in ('', row['organisation_id']):
                        totals[kind, org][row['adoption_status']] += 1
            return dict(totals)

        return self.snapshot_memo(('edition_counts',), build, depends_on_photos=False, release=release)

    def _edition_options(self, releases, species, organisation_id):
        options = []
        for release in releases:
            totals = self._edition_counts(release)
            counts = totals.get((species, organisation_id), Counter())
            unclassified = totals.get(('unknown', organisation_id), Counter()).total() if not species else 0
            if not counts and not unclassified and options:
                continue
            statuses = [dict(key=key, label=label, count=counts[key])
                        for key, label in STATUS_LABELS.items() if counts[key]]
            options.append(dict(date=release['catalogue_as_of'], total=counts.total(), statuses=statuses))
            if unclassified:
                options[-1]['unclassified_count'] = unclassified
        return options

    def items(self, species, organisation_id, status, q, page, page_size, centre_id='', age_key='', *,
              include_previews=False, edition=''):
        release = self.release()
        if edition:
            def versions(_latest):
                fields = {'_id': 0, 'catalogue_as_of': 1, 'run_ids': 1}
                return list(self.db.releases.find({}, fields).sort('catalogue_as_of', -1))

            releases = self.snapshot_memo(('editions',), versions, depends_on_photos=False)
            if edition != 'latest':
                release = next((row for row in releases if row['catalogue_as_of'] == edition), None)
                if release is None:
                    return None
        predicate = self.query_filter(release, species, organisation_id, status, q, centre_id)
        offset = (page - 1) * page_size
        if q.strip():
            cursor = self.db.observations.find(predicate, OBS).sort([('snapshot_date', -1), ('name', 1), ('_id', 1)])
            docs = list(cursor)
            refs = self.references(docs)
            if age_key:
                docs = [obs for obs in docs if age_value(obs, refs[0][obs['listing_id']])[0] == age_key]
            term = q.strip().casefold()
            docs.sort(key=lambda obs: (obs.get('name') or '').strip().casefold() != term)
            total = len(docs)
            docs = docs[offset:offset + page_size]
        else:
            if age_key:
                by_band, _ = self._age_index(release)
                predicate['_id'] = {'$in': by_band.get(age_key, [])}
            total = self.db.observations.count_documents(predicate)
            cursor = self.db.observations.find(predicate, OBS).sort([('snapshot_date', -1), ('name', 1), ('_id', 1)])
            docs = list(cursor.skip(offset).limit(page_size)) if total else []
            refs = self.references(docs) if docs else ({}, {}, {})
        organisations = self.organisation_options(release)
        photos = self.photo_map([row['_id'] for row in docs])
        cards = [self.card(obs, refs, photos[obs['_id']], include_preview=include_previews and index < MAX_INLINE_CARDS)
                 for index, obs in enumerate(docs)]
        result = dict(items=cards, total=total, page=page, page_size=page_size,
                      organisations=organisations, release_date=release['catalogue_as_of'])
        if edition:
            result['editions'] = self._edition_options(releases, species, organisation_id)
        return result

    def swipe_start(self):
        def build(_release):
            page = self.items('', '', 'listed', '', 1, 2, include_previews=True)
            return {key: page[key] for key in ('items', 'total', 'release_date')}

        return self.snapshot_memo(('swipe_start',), build)

    def organisation_options(self, release):
        def build(rel):
            org_ids = self.db.observations.distinct('organisation_id', self.query_filter(rel, status='all'))
            return [dict(id=row['_id'], name=row['name']) for row in self.db.organisations.find({'_id': {'$in': org_ids}}).sort('name', 1)]

        return self.snapshot_memo(('organisations',), build, depends_on_photos=False, release=release)

    def dashboard_organisations(self, species):
        # One release-wide pass for all three species tabs. A selected organisation
        # narrows the chart but must not narrow the counts in its own selector.
        def build(release):
            totals = self._edition_counts(release)
            _, known = self._age_index(release)
            coordinates = self.geography('centre_coordinates.json') or {}
            mapped = Counter(centre['organisation_id'] for centre in self.db.centres.find({}, {'organisation_id': 1})
                             if has_coordinates(coordinates.get(centre['_id'], {})))
            options = self.organisation_options(release)
            by_species = {}
            for kind in ('', *SPECIES):
                by_species[kind] = []
                for org in options:
                    counts = totals.get((kind, org['id']), Counter())
                    by_species[kind].append(dict(org, record_count=counts.total(), listed_count=counts['listed'],
                                                 unknown_count=counts['unknown'], mapped_centre_count=mapped[org['id']],
                                                 known_age_count=known[kind, org['id']]))
            return by_species

        return self.snapshot_memo(('dashboard_organisations',), build, depends_on_photos=False)[species]

    def detail(self, listing_id):
        def build(rel):
            history = list(self.db.observations.find({'listing_id': listing_id}).sort([('snapshot_date', 1), ('_id', 1)]))
            if not history:
                return None
            latest = history[-1]
            refs = self.references([latest])
            photos = self.photo_map([row['_id'] for row in history])
            result = self.card(latest, refs, photos[latest['_id']])
            captions = []
            for obs in history:
                media = photos[obs['_id']]
                captions.append(dict(date=obs['snapshot_date'], date_label=date_label(obs.get('observed_at_raw'), obs['snapshot_date']),
                                     status_label=STATUS_LABELS[obs['adoption_status']], status_raw=obs.get('status_raw'),
                                     source_url=http_url(obs.get('source_url')), listing_url=http_url(obs.get('listing_url')),
                                     photo_count=len(media), photos=self.photos(media),
                                     source_photos=[dict(source_url=http_url(row['source_photo_url']), sha256=row.get('sha256'))
                                                    for row in media if http_url(row.get('source_photo_url'))]))
            male_female = {'male': '雄性', 'female': '雌性'}
            org = refs[1][latest['organisation_id']]
            member_ids = self.db.listing_members.distinct('animal_id', {'listing_id': listing_id})
            members = [row['name'] for row in self.db.animals.find({'_id': {'$in': member_ids}}).sort('name', 1)]
            adoption = latest.get('adopted_at') or {}
            centre_evidence = latest.get('centre_evidence') or {}
            decision = refs[0][listing_id].get('identity_review', {}).get('resolution')
            note = '官網只提供這次可核對的觀察。' if len(history) == 1 else '兩次觀察對應同一則已比對的官網刊登。'
            if decision in {'pending', 'conflict', 'source_key_collision'}:
                note = '來源身份仍有待核對的欄位，時間線只顯示已連到此檔案的觀察。'
            current = latest.get('run_id') in rel['run_ids']
            actionable = current and result['status'] in {'listed', 'foster_option'}
            result.update(in_current_catalogue=current, sex=male_female.get(latest.get('sex')), centre=result['centre_name'],
                          contact_url=public_contact_url(org),
                          centre_evidence_url=http_url(centre_evidence.get('location_reference_url')),
                          official_action_url=result['source_url'] if actionable else None,
                          photos=self.photos(photos[latest['_id']]), listing_url=http_url(latest.get('listing_url')),
                          history=captions, animal_names=members, adopted_date_label=adoption.get('raw'), identity_note=note)
            result['size'] = clean((latest.get('source_values_raw') or {}).get('size_raw')) or None
            result.update(waiting_fields(latest))
            if not current or latest.get('adoption_status') != 'listed':
                # A historical or closed listing is not evidence of a current wait.
                result.update(wait_days=None, wait_days_min=None, wait_days_max=None)
            return result

        # Only memoize existing details so 404s do not pollute snapshot cache.
        release = self.release()
        version = (release.get('catalogue_as_of'), tuple(release.get('run_ids') or ()))
        cache_key = (version, self.has_photo_archive(), ('detail', listing_id))
        cached = self._lru_get(self._snapshot_cache, cache_key)
        if cached is not None:
            return cached
        computed = build(release)
        if computed is not None:
            self._lru_put(self._snapshot_cache, cache_key, computed, SNAPSHOT_CACHE_LIMIT)
        return computed

    def story(self, listing_id, refresh=False):
        obs = self.db.observations.find_one({'listing_id': listing_id}, sort=[('snapshot_date', -1), ('_id', -1)])
        if not obs:
            return None
        result = snapshot_story(obs)
        result['can_refresh'] = can_refresh_story(result['source_url'], obs['organisation_id'])
        return refresh_story(result, obs) if refresh and result['can_refresh'] else result

    @lru_cache(maxsize=4)
    def geography(self, filename):
        file = self.data_dir / filename
        return json.loads(file.read_text(encoding='utf-8')) if file.is_file() else None

    def timeline(self):
        def build(_rel):
            rows = list(self.db.metrics.find({'publisher_id': 'hkscda', 'metric_code': 'adoptions', 'species': {'$in': SPECIES}})
                        .sort([('period_label', 1), ('species', 1)]))
            values = {}
            for row in rows:
                month = row['period_label']
                entry = values.setdefault(month, dict(period=month, cat=None, dog=None, source_url=http_url(row['source_url'])))
                entry[row['species']] = row['value']
            if not values:
                return [], None
            start, stop = min(values), max(values)
            low = date.fromisoformat(start + '-01')
            high = date.fromisoformat(stop + '-01')
            series = []
            for year in range(low.year, high.year + 1):
                for month in range(low.month if year == low.year else 1, (high.month if year == high.year else 12) + 1):
                    key = f'{year:04d}-{month:02d}'
                    series.append(values.get(key, dict(period=key, cat=None, dog=None, source_url=None)))
            return series, values[stop]['source_url']

        return self.snapshot_memo(('timeline',), build, depends_on_photos=False)

    def dashboard(self, species, organisation_id, include_districts=True):
        def build(release):
            docs = list(self.db.observations.find(self.query_filter(release, species, organisation_id), OBS)
                        .sort([('snapshot_date', -1), ('name', 1), ('_id', 1)]))
            refs = self.references(docs) if docs else ({}, {}, {})
            ages, placement, by_organisation, groups = Counter(), Counter(), Counter(), Counter()
            sample = []
            for obs in docs:
                card = self.card(obs, refs)
                ages[card['age_key']] += 1
                placement[card['centre_id']] += 1
                by_organisation[card['organisation_id']] += 1
                key = (card['age_key'], card['centre_id'])
                if groups[key] < 3:
                    sample.append(card)
                    groups[key] += 1
            dimensions = self.geography('centre_coordinates.json') or {}
            centres = []
            all_orgs = {row['_id']: row['name'] for row in self.db.organisations.find({}, {'name': 1})}
            centre_filter = {'organisation_id': organisation_id} if organisation_id else {}
            for centre in self.db.centres.find(centre_filter).sort('name', 1):
                coord = dimensions.get(centre['_id'], {})
                centres.append(dict(id=centre['_id'], name=centre['name'], short_name=coord.get('short_name') or centre['name'],
                                    district=coord.get('district_name'), organisation=all_orgs[centre['organisation_id']],
                                    organisation_id=centre['organisation_id'], address=centre['public_address'],
                                    longitude=coord.get('longitude'), latitude=coord.get('latitude'), count=placement[centre['_id']],
                                    organisation_listing_count=by_organisation[centre['organisation_id']],
                                    source_url=http_url(centre['source_url']), photo_url=http_url(coord.get('photo_url')),
                                    coordinate_source_url=http_url(coord.get('map_source_url') or coord.get('source_url'))))
            mapped = [centre for centre in centres if has_coordinates(centre)]
            plotted = sum(centre['count'] for centre in mapped)
            map_coverage = dict(plotted_listings=plotted, mapped_organisations=len({centre['organisation_id'] for centre in mapped}),
                                mapped_centres=len(mapped),
                                map_points=len({(centre['longitude'], centre['latitude']) for centre in mapped}))
            timeline, series_source = self.timeline()
            return dict(total=len(docs), unknown_centre=placement[None], centre_unavailable_count=len(docs) - placement[None] - plotted,
                        map_coverage=map_coverage,
                        release_date=release['catalogue_as_of'], older_count=sum(row['snapshot_date'] < release['catalogue_as_of'] for row in docs),
                        centres=centres, districts_source_url=DISTRICT_SOURCE,
                        ages=[dict(key=code, label=label, count=ages[code]) for code, label in AGE_LABELS.items()],
                        timeline=timeline, timeline_source_url=series_source, timeline_source_label='香港拯救貓狗協會每月領養報告',
                        listings=sample, organisations=self.dashboard_organisations(species))

        summary = self.snapshot_memo(('dashboard', species, organisation_id), build)
        if include_districts:
            return {**summary, 'districts_geojson': self.geography('districts.geojson')}
        return summary

    def _hero_pet(self, release, species):
        predicate = self.query_filter(release, species=species)
        predicate['name'] = {'$type': 'string', '$nin': ['', '名稱未公佈']}
        order = [('snapshot_date', -1), ('name', 1), ('_id', 1)]
        with self.db.observations.find(predicate, OBS).sort(order) as cursor:
            while batch := list(islice(cursor, 24)):
                media = self.photo_map([row['_id'] for row in batch])
                for row in batch:
                    photos = media[row['_id']]
                    name = row.get('name')
                    if isinstance(name, str) and name.strip() not in ('', '名稱未公佈') and self.photos(photos, 1):
                        return self.card(row, self.references([row]), photos)
        return None

    def overview(self):
        def build(release):
            counts = {species: self.db.observations.count_documents(self.query_filter(release, species=species)) for species in SPECIES}
            overview = dict(release_date=release['catalogue_as_of'], counts=counts, total_listed=sum(counts.values()),
                            organisation_count=len(self.organisation_options(release)), centre_count=self.db.centres.count_documents({}),
                            hero_pets={'cat': None, 'dog': None}, hero_waiting=None, featured=None,
                            latest_monthly_adoption=latest_monthly_adoption(self.timeline()[0]),
                            wait_summary=wait_summary(self.db.observations.find(self.query_filter(release), WAIT_OBS)))
            if self.has_photo_archive():
                pets = {species: self._hero_pet(release, species) for species in SPECIES}
                overview.update(hero_pets=pets, hero_waiting=pets['dog'] or pets['cat'])
            case = self.detail(HERO_LISTING)
            if case:
                overview['featured'] = {key: case[key] for key in ('id', 'name', 'species', 'photo_url', 'organisation', 'status_label', 'snapshot_date')}
                observations = [dict(date=row['date'], status_label=row['status_label']) for row in case['history']]
                span_days = None
                if len(observations) >= 2:
                    first, last = iso(observations[0]['date']), iso(observations[-1]['date'])
                    if first and last:
                        span_days = max(1, (last - first).days)
                overview['featured'].update(observations=observations, span_days=span_days)
            return overview

        return self.snapshot_memo(('overview',), build)
