import hashlib
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlencode

from fastapi import FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pymongo.errors import PyMongoError
from starlette.concurrency import run_in_threadpool
from starlette.middleware.gzip import GZipMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .accounts_api import router as accounts_router
from .catalog import Catalogue, STATUS_LABELS
from .previews import ORIGINAL_TYPES, photo_preview
from .research_api import router as research_router


BACKEND = Path(__file__).resolve().parent
ROOT = BACKEND.parent
STATIC = ROOT / 'static'
SNAPSHOT_CACHE_CONTROL = 'public, max-age=300, stale-while-revalidate=3600'
SNAPSHOT_ETAG_VERSION = '6'
STATIC_IMMUTABLE_CACHE = 'public, max-age=31536000, immutable'
STATIC_DEFAULT_CACHE = 'public, max-age=3600'
SNAPSHOT_API_PATHS = {'/api/overview', '/api/dashboard', '/api/research', '/api/listings'}

catalogue = Catalogue(
    os.environ.get('ADOPTION_MONGO_URI', 'mongodb://127.0.0.1:27017'),
    os.environ.get('ADOPTION_DB_NAME', 'waiting_for_home_20261123'),
    Path(os.environ.get('ADOPTION_ARCHIVE_ROOT', str(ROOT / 'archive'))).expanduser(),
    BACKEND / 'data',
)
Species = Literal['', 'cat', 'dog']
BrowseStatus = Literal['all', *STATUS_LABELS]
accounts_api = accounts_router(catalogue)


@asynccontextmanager
async def lifespan(_app):
    try:
        catalogue.ensure_indexes()
        accounts_api.ensure_indexes()
    except PyMongoError:
        pass
    yield
    catalogue.client.close()


app = FastAPI(title='等一個家｜手機 Demo', lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(GZipMiddleware, minimum_size=500)


def test_origin_host(origin):
    if not origin:
        return None
    label = r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
    tld = r'[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?'
    match = re.fullmatch(rf'https://((?:{label}\.)+{tld})/?', origin.lower())
    if not match or len(match[1]) > 253:
        raise ValueError('ADOPTION_TEST_ORIGIN must be https:// followed by one exact DNS hostname')
    return match[1]


def is_snapshot_api_request(request: Request) -> bool:
    if request.method not in {'GET', 'HEAD'}:
        return False
    path = request.url.path
    if path in SNAPSHOT_API_PATHS:
        return True
    if re.fullmatch(r'/api/listings/[^/]+', path):
        return True
    if re.fullmatch(r'/api/listings/[^/]+/story', path):
        refresh = request.query_params.get('refresh', '').strip().lower()
        return refresh not in {'1', 'true', 'yes', 'on', 't', 'y'}
    return False


def build_snapshot_etag(request: Request, release_date: str, has_photos: bool) -> str:
    # FastAPI takes the last value for each scalar query parameter.
    canonical_query = urlencode(sorted(request.query_params.items()))
    raw = f'{SNAPSHOT_ETAG_VERSION}:{release_date}:{int(has_photos)}:{request.url.path}?{canonical_query}'.encode('utf-8')
    digest = hashlib.sha256(raw).hexdigest()[:24]
    return f'W/"{digest}"'


def etag_matches(header_value: str, current_etag: str) -> bool:
    if not header_value:
        return False
    return any(token.strip() == current_etag for token in header_value.split(','))


test_host = test_origin_host(os.environ.get('ADOPTION_TEST_ORIGIN', '').strip())
configured_hosts = os.environ.get('ADOPTION_ALLOWED_HOSTS', '127.0.0.1,localhost')
allowed_hosts = [host.strip() for host in configured_hosts.split(',') if host.strip()]
if test_host:
    allowed_hosts.append(test_host)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=allowed_hosts, www_redirect=test_host is None)
app.mount('/static', StaticFiles(directory=STATIC), name='static')
app.include_router(accounts_api)
app.include_router(research_router(catalogue))


@app.middleware('http')
async def same_origin_and_caching(request: Request, call_next):
    # The tunnel terminates HTTPS and preserves the public Host. Its loopback
    # upstream is plain HTTP; callers cannot select an origin via proxy headers.
    host = request.headers.get('host', '').lower()
    is_test_host = test_host is not None and host.partition(':')[0] == test_host
    if is_test_host:
        if host not in (test_host, f'{test_host}:443'):
            return JSONResponse({'detail': 'Invalid host header'}, status_code=400)
        request.scope['scheme'] = 'https'
    if request.method in {'POST', 'PUT', 'DELETE'}:
        origin = request.headers.get('origin')
        expected_origin = f'https://{test_host}' if is_test_host else f'{request.url.scheme}://{request.url.netloc}'
        if origin and origin != expected_origin:
            return JSONResponse({'detail': '請在《等一個家》Demo 內操作。'}, status_code=403)

    path = request.url.path
    snapshot_etag = None
    if not is_test_host and is_snapshot_api_request(request):
        try:
            release_date, has_photos = await run_in_threadpool(catalogue.release_tag)
            snapshot_etag = build_snapshot_etag(request, release_date, has_photos)
            if etag_matches(request.headers.get('if-none-match', ''), snapshot_etag):
                return Response(
                    status_code=304,
                    headers={'ETag': snapshot_etag, 'Cache-Control': SNAPSHOT_CACHE_CONTROL},
                )
        except (PyMongoError, LookupError):
            snapshot_etag = None

    response = await call_next(request)
    if path.startswith(('/api/account', '/api/auth')):
        response.headers['Cache-Control'] = 'no-store'
    elif path == '/api/maps-config' or (path.endswith('/story') and not snapshot_etag):
        response.headers['Cache-Control'] = 'no-store'
    elif snapshot_etag and response.status_code == 200:
        response.headers['ETag'] = snapshot_etag
        response.headers['Cache-Control'] = SNAPSHOT_CACHE_CONTROL
    elif request.method in {'GET', 'HEAD'} and path.startswith('/static/') and response.status_code == 200:
        if 'v' in request.query_params:
            response.headers['Cache-Control'] = STATIC_IMMUTABLE_CACHE
        else:
            response.headers.setdefault('Cache-Control', STATIC_DEFAULT_CACHE)
    return response


@app.exception_handler(PyMongoError)
async def database_error(_request: Request, _error: PyMongoError):
    return JSONResponse({'detail': '無法連接領養資料庫，請稍後再試。'}, status_code=503)


@app.exception_handler(LookupError)
async def release_error(_request: Request, _error: LookupError):
    return JSONResponse({'detail': '找不到已匯入的領養資料版本。'}, status_code=503)


@app.get('/')
def index():
    return FileResponse(STATIC / 'index.html', headers={'Cache-Control': 'no-cache'})


@app.get('/manifest.webmanifest')
def manifest():
    return FileResponse(STATIC / 'manifest.webmanifest', media_type='application/manifest+json',
                        headers={'Cache-Control': 'public, max-age=3600'})


@app.get('/sw.js')
def worker():
    return FileResponse(STATIC / 'sw.js', media_type='text/javascript', headers={'Cache-Control': 'no-cache'})


@app.get('/api/health')
def health():
    release = catalogue.release()
    return {'ok': True, 'source': 'mongodb', 'release_date': release['catalogue_as_of']}


@app.get('/api/overview')
def overview(include_swipe_start: bool = False):
    result = catalogue.overview()
    if include_swipe_start:
        first_cards = catalogue.swipe_start()
        if first_cards['release_date'] == result['release_date']:
            return {**result, 'swipe_start': first_cards}
    return result


@app.get('/api/maps-config')
def maps_config():
    key = os.environ.get('ADOPTION_GOOGLE_MAPS_BROWSER_KEY', '').strip()
    return {'apiKey': key or os.environ.get('VITE_GOOGLE_MAPS_API_KEY', '').strip()}


@app.get('/api/listings')
def listings(species: Literal['', 'cat', 'dog', 'unknown'] = '', organisation_id: Annotated[str, Query(max_length=80)] = '',
             status: BrowseStatus = 'listed', q: Annotated[str, Query(max_length=100)] = '',
             page: Annotated[int, Query(ge=1, le=10000)] = 1, page_size: Annotated[int, Query(ge=1, le=60)] = 12,
             centre_id: Annotated[str, Query(max_length=100)] = '',
             age_key: Literal['', 'young', 'adult', 'senior', 'group', 'unknown'] = '', include_previews: bool = False,
             edition: Annotated[str, Query(pattern=r'^(?:latest|[0-9]{4}-[0-9]{2}-[0-9]{2})?$')] = ''):
    if species == 'unknown' and not edition:
        raise HTTPException(422, '請指定要查閱的名錄版本。')
    result = catalogue.items(species, organisation_id, status, q, page, page_size, centre_id, age_key,
                             include_previews=include_previews, edition=edition)
    if result is None:
        raise HTTPException(404, '找不到這個名錄版本。')
    return result


@app.get('/api/listings/{listing_id}')
def listing(listing_id: str):
    result = catalogue.detail(listing_id)
    if result is None:
        raise HTTPException(404, '找不到這則動物檔案。')
    return result


@app.get('/api/listings/{listing_id}/story')
def listing_story(listing_id: str, refresh: bool = False):
    result = catalogue.story(listing_id, refresh)
    if result is None:
        raise HTTPException(404, '找不到這則動物檔案。')
    return result


@app.get('/api/dashboard')
def dashboard(species: Species = '', organisation_id: Annotated[str, Query(max_length=80)] = '',
              include_districts: bool = True):
    return catalogue.dashboard(species, organisation_id, include_districts)


@app.get('/api/map-districts')
def map_districts():
    return FileResponse(BACKEND / 'data' / 'districts.geojson', media_type='application/geo+json')


@app.get('/media/{media_id}')
def media(media_id: str, view: Literal['original', 'card', 'swipe', 'thumb'] = 'original'):
    file = catalogue.media_file(media_id)
    if file is None:
        raise HTTPException(404, '找不到可檢視的照片。')
    try:
        stat = file.stat()
    except FileNotFoundError:
        raise HTTPException(404, '找不到可檢視的照片。') from None
    headers = {'Cache-Control': 'private, max-age=86400, immutable', 'X-Content-Type-Options': 'nosniff'}
    if view != 'original':
        preview = photo_preview(file, view, stat)
        if preview is not None:
            return Response(preview, media_type='image/webp', headers=headers)
    return FileResponse(file, media_type=ORIGINAL_TYPES.get(file.suffix.lower()), stat_result=stat, headers=headers)
