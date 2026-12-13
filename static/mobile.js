import { ASSET_QUERY, SWIPE_PAGE_SIZE, SWIPE_VIEW_MODE_KEY, createPetLoader, el, embeddedCover, ensureStylesheet, petSymbol, previewPhotoUrl } from './dom.js?v=43.0&rev=1';
import { createAccount } from './account.js?v=43.0&rev=1';
import { ICONS } from './icons.js?v=43.0&rev=1';
import { mountArticles, openGuide } from './learn.js?v=43.0&rev=1';
import { changeScreen, leaveTracks, motionEnabled, play, revealTotals, stopMotion } from './motion.js?v=43.0&rev=1';

const SNAPSHOT_CACHE_LIMIT = 200;
const SNAPSHOT_CACHE_MS = 5 * 60 * 1000;
const byId = id => document.getElementById(id);
const views = ['home', 'discover', 'insights', 'saved', 'account', 'privacy-policy'];
const newText = (tag, text, className = '') => el(tag, className, text);

const snapshotCache = new Map();
const inflightGets = new Map();
const modulePromises = new Map();
const isTestTunnel = ['.trycloudflare.com', '.app.lhr.life', '.srv.us', '.devtunnels.ms']
  .some(suffix => location.hostname.endsWith(suffix));
let gatedSession = isTestTunnel;

function loadModule(path) {
  let pendingModule = modulePromises.get(path);
  if (!pendingModule) {
    pendingModule = import(`${path}?${ASSET_QUERY}`).catch(error => {
      modulePromises.delete(path);
      throw error;
    });
    modulePromises.set(path, pendingModule);
  }
  return pendingModule;
}

function isSnapshotGet(path, params = {}) {
  if (path === '/api/overview' || path === '/api/map-districts' || path === '/api/listings' ||
      path === '/api/dashboard' || path === '/api/research') {
    return true;
  }
  if (/^\/api\/listings\/[^/]+$/.test(path)) return true;
  if (/^\/api\/listings\/[^/]+\/story$/.test(path)) return !params?.refresh;
  return false;
}

function buildRequestUrl(path, params = {}) {
  const url = new URL(path, location.origin);
  const entries = Object.entries(params)
    .filter(([, value]) => value !== '' && value !== null && value !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  for (const [key, value] of entries) {
    url.searchParams.set(key, value);
  }
  return url;
}

function readSnapshotCache(key) {
  if (!snapshotCache.has(key)) return undefined;
  const entry = snapshotCache.get(key);
  snapshotCache.delete(key);
  if (entry.expiresAt <= Date.now()) return undefined;
  snapshotCache.set(key, entry);
  return entry.value;
}

function writeSnapshotCache(key, value) {
  if (snapshotCache.has(key)) snapshotCache.delete(key);
  else if (snapshotCache.size >= SNAPSHOT_CACHE_LIMIT) {
    const oldestKey = snapshotCache.keys().next().value;
    if (oldestKey !== undefined) snapshotCache.delete(oldestKey);
  }
  snapshotCache.set(key, {value, expiresAt: Date.now() + SNAPSHOT_CACHE_MS});
}

async function fetchJson(method, url, { body, cacheable = false, silent = false } = {}) {
  const options = {
    method,
    cache: cacheable ? 'default' : 'no-store',
    credentials: 'same-origin',
    redirect: 'manual',
    headers: { Accept: 'application/json' },
  };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(url, options);
  if (response.headers.get('X-Group-Access') === 'active') {
    if (!gatedSession) snapshotCache.clear();
    gatedSession = true;
    byId('group-logout').hidden = false;
  }
  const redirected = response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400);
  const gateDeniedWrite = method !== 'GET' && response.status === 401 &&
    (response.headers.get('content-type') || '').toLowerCase().startsWith('text/plain');
  if ((redirected || gateDeniedWrite) && isTestTunnel) {
    throw testAccessRequired(url.pathname, false, silent);
  }
  const expiredDetail = response.status === 401 && gatedSession && url.pathname.startsWith('/api/listings/');
  let payload;
  try {
    payload = await response.json();
  } catch {
    if (!expiredDetail) {
      const error = new Error('資料服務目前無法回應。');
      error.status = response.status;
      throw error;
    }
  }
  if (!response.ok) {
    const groupLogin = response.status === 401 && payload?.code === 'group_login_required';
    if (groupLogin || expiredDetail) {
      throw testAccessRequired(url.pathname, groupLogin, silent);
    }
    const error = new Error(typeof payload?.detail === 'string' ? payload.detail : '未能完成此項操作。');
    error.status = response.status;
    throw error;
  }
  return payload;
}

async function request(method, path, { params = {}, body, silent = false } = {}) {
  const url = buildRequestUrl(path, params);
  const cacheable = method === 'GET' && isSnapshotGet(url.pathname, params);
  if (!cacheable) {
    return fetchJson(method, url, { body, cacheable: false, silent });
  }
  const key = url.pathname + url.search;
  const cached = gatedSession ? undefined : readSnapshotCache(key);
  if (cached !== undefined) return cached;

  let pendingRequest = inflightGets.get(key);
  if (!pendingRequest) {
    const generation = discoverGeneration;
    pendingRequest = fetchJson('GET', url, { cacheable: !gatedSession, silent })
      .then(payload => {
        if (!gatedSession && generation === discoverGeneration) writeSnapshotCache(key, payload);
        return payload;
      })
      .finally(() => {
        if (inflightGets.get(key) === pendingRequest) inflightGets.delete(key);
      });
    inflightGets.set(key, pendingRequest);
  }
  return pendingRequest;
}

const api = {
  get: (path, params) => request('GET', path, { params }),
  prefetch: (path, params) => {
    if (!gatedSession) request('GET', path, { params, silent: true }).catch(() => {});
  },
  post: (path, body) => request('POST', path, { body }),
  put: (path, body) => request('PUT', path, { body }),
  delete: path => request('DELETE', path),
};

function readWhileModuleLoads(path, params) {
  const pending = api.get(path, params);
  // The view handles errors, including a response that arrives before its JavaScript.
  pending.catch(() => {});
  return pending;
}

const validId = id => typeof id === 'string' && /^listing_[\w-]{1,200}$/.test(id);
const photoUrl = path => (typeof path === 'string' && /^\/media\/[\w-]+$/.test(path) ? path : null);

function scheduleIdle(callback) {
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => callback(), { timeout: 1200 });
  } else {
    setTimeout(callback, 140);
  }
}

const prefetchedAnimals = new Set();
function prefetchAnimal(id) {
  if (gatedSession || !validId(id) || prefetchedAnimals.has(id)) return;
  prefetchedAnimals.add(id);
  const generation = discoverGeneration;
  scheduleIdle(() => {
    if (discoverGeneration !== generation) return;
    const encoded = encodeURIComponent(id);
    api.prefetch(`/api/listings/${encoded}`);
    api.prefetch(`/api/listings/${encoded}/story`);
  });
}

let swipeView, insightsView, screen = '';
let discoverPromise = null;
let discoverGeneration = 0;
let homeOverview = null, homeOverviewAt = 0;
let discoverWarmup = null;
let latestDiscoverRoute = { centreId: '', species: '' };
let verifyingFocusRoute = null;
let waitingOrigin = null;
let insightsPromise = null;
let pendingInsightsRoute = null;
let latestProfileTicket = 0;
const scrollPositions = new Map();
const mounts = new Set();
const announcements = newText('div', '', 'app-sr-only');
announcements.setAttribute('aria-live', 'polite');
document.body.append(announcements);

const account = createAccount({
  api, onChange: refreshAccount,
  navigate(view) {
    // An explicit quiz choice starts a fresh deck, including the “either” choice.
    // Normal tab navigation keeps the reader's filters and position.
    if (view.split('?', 1)[0] === 'discover') {
      resetDiscoverView();
      scrollPositions.delete('discover');
    }
    goTo(view);
  },
});
const favorites = () => account.getUser()?.favorites || [];
const isSaved = id => favorites().some(item => item.id === id);
const pending = new Set();

function resetDiscoverView() {
  discoverGeneration++;
  clearDiscoverWarmup();
  swipeView?.destroy();
  swipeView = null;
  discoverPromise = null;
  byId('swipe-root').replaceChildren();
}

function clearSwipeSession() {
  resetDiscoverView();
  homeOverview = null;
  homeOverviewAt = 0;
  snapshotCache.clear();
  inflightGets.clear();
  prefetchedAnimals.clear();
}

function testAccessRequired(path, useKey, silent = false) {
  clearSwipeSession();
  const detailId = path.startsWith('/api/listings/') ? path.slice('/api/listings/'.length).split('/', 1)[0] : '';
  const profileId = detailId || document.querySelector('.animal-sheet[open]')?.dataset.listingId;
  const returnUrl = new URL('/', location.origin);
  const focus = screen === 'discover' && !document.querySelector('dialog[open]') && verifyingFocusRoute;
  const resumeDeck = focus && (path === '/api/listings' || detailId === focus.focusId);
  if (resumeDeck) {
    const params = new URLSearchParams({ focus: focus.focusId });
    if (focus.fromTab) params.set('from', focus.fromTab);
    if (focus.returnSpecies) params.set('return_species', focus.returnSpecies);
    returnUrl.searchParams.set('resume', 'discover?' + params);
  } else if (validId(profileId)) {
    returnUrl.searchParams.set('animal', profileId);
    returnUrl.hash = location.hash || '#home';
    // The gateway needs a document request even when this profile is already open.
    if (!useKey) returnUrl.searchParams.set('resume', returnUrl.hash.slice(1));
  } else {
    returnUrl.searchParams.set('resume', location.hash.slice(1) || 'home');
  }
  const error = new Error(useKey ? '請用小組帳戶和密鑰登入。' : '請重新驗證小組測試登入狀態，再返回這一頁。');
  error.code = 'test-access';
  error.status = 401;
  error.action = useKey ? '登入' : '重新驗證';
  error.href = useKey
    ? '/group/login?' + new URLSearchParams({ next: returnUrl.pathname + returnUrl.search + returnUrl.hash })
    : returnUrl.href;
  if (!silent && (!detailId || resumeDeck)) showVerificationNotice(error);
  return error;
}

function showVerificationNotice(error) {
  const modal = Array.from(document.querySelectorAll('dialog[open]')).at(-1);
  const content = modal?.querySelector('.as-scroll, .wfa-body, .pet-action-body') || modal || byId('app-content');
  if (!content) return;
  byId('test-access-notice')?.remove();
  const notice = newText('aside', '', 'source-note');
  notice.id = 'test-access-notice';
  notice.setAttribute('role', 'alert');
  const verify = newText('a', error.action + '並返回', 'app-action app-action-soft');
  verify.href = error.href;
  notice.append(newText('p', error.message), verify);
  content.prepend(notice);
  notice.scrollIntoView({ block: 'nearest' });
  error.handled = true;
}

function updateGreeting() {
  const dateNode = byId('home-date');
  const greetNode = byId('home-greeting');
  if (dateNode) {
    try {
      const formatted = new Intl.DateTimeFormat('zh-HK', {
        month: 'long',
        day: 'numeric',
        weekday: 'long',
      }).format(new Date());
      dateNode.textContent = formatted;
    } catch {
      dateNode.textContent = '香港公開領養名錄';
    }
  }
  if (greetNode) {
    const current = account.getUser();
    greetNode.textContent = current?.displayName
      ? `你好，${current.displayName}`
      : '你好';
  }
}

function refreshAccount(user, previousId) {
  if (previousId && previousId !== user?.id) {
    clearSwipeSession();
    if (screen === 'discover') ensureDiscover(latestDiscoverRoute);
  }
  const countBadge = byId('header-count');
  if (countBadge) {
    const count = favorites().length;
    countBadge.textContent = count ? count.toLocaleString('zh-HK') : '';
    countBadge.hidden = count === 0;
  }
  updateGreeting();
  refreshSaved();
  swipeView?.refreshSaved();
}

async function toggleSaved(item, {saveOnly = false} = {}) {
  if (!validId(item?.id) || pending.has(item.id)) return null;
  pending.add(item.id);
  try {
    if (!(await account.requireUser('收藏'))) return null;
    if (saveOnly && isSaved(item.id)) return true;
    const path = `/api/account/favorites/${item.id}`;
    const result = isSaved(item.id) ? await api.delete(path) : await api.put(path);
    account.setUser(result.user);
    const selected = isSaved(item.id);
    announcements.textContent = `${selected ? '已收藏' : '已取消收藏'} ${item.name || ''}`;
    return selected;
  } catch (error) {
    if (error.status === 401 && error.code !== 'test-access') await account.load({ refresh: true });
    announcements.textContent = error.message;
    return null;
  } finally {
    pending.delete(item.id);
  }
}

const onShare = async item => {
  try {
    const [{ openShare }] = await Promise.all([
      loadModule('./actions.js'),
      ensureStylesheet('/static/actions.css', 'pet-action-styles'),
    ]);
    return await openShare(item);
  } catch {
    announcements.textContent = '暫時無法開啟分享功能。';
    return false;
  }
};

const onApply = async item => {
  const [{ startApplication }] = await Promise.all([
    loadModule('./actions.js'),
    ensureStylesheet('/static/actions.css', 'pet-action-styles'),
  ]);
  return startApplication(item, {
    requireUser: account.requireUser,
    requireQuestionnaire: account.requireQuestionnaire,
  });
};

const openProfile = async (id, { fromDeepLink = false } = {}) => {
  if (!validId(id)) return;
  const ticket = ++latestProfileTicket;
  const detailPath = '/api/listings/' + encodeURIComponent(id);
  const detailRequest = readWhileModuleLoads(detailPath);
  try {
    const [{ openAnimal }] = await Promise.all([
      loadModule('./profile.js'),
      ensureStylesheet('/static/profile.css', 'animal-sheet-styles'),
    ]);
    if (ticket !== latestProfileTicket) return;
    const opened = openAnimal(id, {
      api,
      fromDeepLink,
      isSaved,
      toggleSaved,
      onShare,
      onApply,
      onClose: () => swipeView?.refreshSaved(),
    }, detailRequest);
    swipeView?.setActive();
    return opened;
  } catch (error) {
    // Dynamic imports omit HTTP status. The parallel detail request can still
    // identify an expired group session before the profile module opens.
    if (gatedSession && error?.status !== 401 && !error?.handled) {
      try { await detailRequest; }
      catch (cause) { if (cause?.status === 401) error = cause; }
    }
    if (ticket !== latestProfileTicket || error?.handled) return;
    if (error?.status === 401 && (gatedSession || error.code === 'test-access')) {
      showVerificationNotice(error.code === 'test-access' ? error : testAccessRequired(detailPath, false, false));
    } else {
      announcements.textContent = '暫時未能載入動物檔案模組。';
    }
  }
};

function buildModuleSkeleton(kind) {
  const wrap = newText('div', '', 'wfh-module-skeleton');
  wrap.append(
    createPetLoader('', kind === 'discover' ? '正在載入探索頁面…' : '正在載入領養數據…'),
    newText('div', '', 'wfh-skel-bar wfh-skel-head'),
    newText('div', '', kind === 'discover' ? 'wfh-skel-card wfh-skel-tall' : 'wfh-skel-card'),
  );
  return wrap;
}

function requestOpeningCover(url, priority) {
  const image = new Image();
  image.fetchPriority = priority;
  image.decoding = 'async';
  image.referrerPolicy = 'no-referrer';
  image.src = url;
  return image;
}

function clearDiscoverWarmup() {
  const image = discoverWarmup?.coverImage;
  if (discoverWarmup) discoverWarmup.coverImage = null;
  discoverWarmup = null;
  if (image && !image.complete) image.removeAttribute('src');
}

function warmDiscoverOnIntent() {
  const connection = navigator.connection;
  if (discoverWarmup || screen !== 'home' || swipeView || discoverPromise || !homeOverview ||
      document.hidden || document.querySelector('dialog[open]') || Date.now() - homeOverviewAt >= SNAPSHOT_CACHE_MS ||
      connection?.saveData || /^(slow-2g|2g|3g)$/.test(connection?.effectiveType || '')) return;
  try { if (sessionStorage.getItem(SWIPE_VIEW_MODE_KEY) === 'grid') return; } catch {}
  const warm = {};
  discoverWarmup = warm;
  homeOverview.then(overview => {
    const seed = overview?.swipe_start;
    if (discoverWarmup !== warm || document.hidden || screen !== 'home' || document.querySelector('dialog[open]')) return;
    const url = previewPhotoUrl(seed?.items?.[0]?.photo_url, 'swipe');
    if (url) warm.coverImage = requestOpeningCover(url, 'low');
  });
}

for (const link of document.querySelectorAll('a[href="#discover"]')) {
  link.addEventListener('pointerdown', event => { if (event.isPrimary && event.button === 0) warmDiscoverOnIntent(); });
  link.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') warmDiscoverOnIntent(); });
  link.addEventListener('focus', warmDiscoverOnIntent);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) clearDiscoverWarmup(); });

async function getFocusedListing(route) {
  verifyingFocusRoute = route;
  try {
    const item = await api.get('/api/listings/' + encodeURIComponent(route.focusId));
    if (verifyingFocusRoute === route) verifyingFocusRoute = null;
    return item;
  } catch (error) {
    // Both the list and the detail can report an expired session. Keep the same return link.
    if (error.code !== 'test-access' && verifyingFocusRoute === route) verifyingFocusRoute = null;
    throw error;
  }
}

function ensureDiscover(route) {
  latestDiscoverRoute = route;
  if (swipeView) {
    swipeView.setRoute(latestDiscoverRoute);
    if (route.focusId) latestDiscoverRoute = { centreId: '', species: '' };
    return Promise.resolve(swipeView);
  }
  if (route.species || route.centreId || route.focusId) {
    clearDiscoverWarmup();
    byId('swipe-root').querySelector('.wfh-deck-opening-photo')?.remove();
  }
  if (!discoverPromise) {
    const generation = discoverGeneration;
    const root = byId('swipe-root');
    root.replaceChildren(buildModuleSkeleton('discover'));
    const initialPage = {
      ...route,
      promise: readWhileModuleLoads('/api/listings', {
        species: route.species, centre_id: route.centreId, status: 'listed', page: 1, page_size: SWIPE_PAGE_SIZE,
        include_previews: true,
      }),
    };
    if (route.focusId) {
      initialPage.focusPromise = getFocusedListing(route);
      // The response can arrive before the swipe module attaches its handlers.
      initialPage.focusPromise.catch(() => {});
    }
    if (!route.focusId && !route.species && !route.centreId && homeOverview && Date.now() - homeOverviewAt < SNAPSHOT_CACHE_MS) {
      initialPage.coverImage = discoverWarmup?.coverImage;
      discoverWarmup = initialPage;
      initialPage.seed = homeOverview.then(overview => {
        const seed = overview?.swipe_start;
        if (generation !== discoverGeneration) return null;
        if (swipeView || screen !== 'discover' || latestDiscoverRoute.focusId || latestDiscoverRoute.species || latestDiscoverRoute.centreId ||
            document.hidden || document.querySelector('dialog[open]')) return seed;
        try { if (sessionStorage.getItem(SWIPE_VIEW_MODE_KEY) === 'grid') return seed; } catch {}
        const first = seed?.items?.[0];
        const preview = embeddedCover(first);
        if (preview) {
          const photo = newText('img', '', 'wfh-deck-opening-photo');
          photo.alt = `${first.name} 的待領養相片預覽`;
          photo.src = preview;
          root.querySelector('.wfh-skel-card')?.append(photo);
        }
        const url = previewPhotoUrl(first?.photo_url, 'swipe');
        if (url) {
          const image = initialPage.coverImage;
          if (image?.getAttribute('src') === url) image.fetchPriority = 'high';
          else initialPage.coverImage = requestOpeningCover(url, 'high');
        }
        return seed;
      });
    } else clearDiscoverWarmup();
    discoverPromise = Promise.all([
      loadModule('./swipe.js'),
      ensureStylesheet('/static/swipe.css', 'waiting-for-home-swipe-css'),
    ])
      .then(([{ mountSwipe }]) => {
        if (generation !== discoverGeneration) return null;
        discoverWarmup = null;
        root.replaceChildren();
        swipeView = mountSwipe(root, {
          initialRoute: latestDiscoverRoute,
          initialPage,
          api,
          getFocusedListing,
          async getOverview() {
            // The home response already includes both the seed cards and waiting statistics.
            if (homeOverview && Date.now() - homeOverviewAt < SNAPSHOT_CACHE_MS) {
              const overview = await homeOverview;
              if (overview && generation === discoverGeneration) return overview;
            }
            return api.get('/api/overview');
          },
          openProfile: id => openProfile(id),
          prefetchAnimal,
          hasUser: () => Boolean(account.getUser()),
          isSaved,
          toggleSaved,
          onGuide: openGuide,
          onShare,
          onApply,
        });
        if (latestDiscoverRoute.focusId) latestDiscoverRoute = { centreId: '', species: '' };
        return swipeView;
      })
      .catch(() => {
        if (generation !== discoverGeneration) return null;
        clearDiscoverWarmup();
        discoverPromise = null;
        const retry = newText('button', '重試');
        retry.type = 'button';
        retry.addEventListener('click', () => ensureDiscover(latestDiscoverRoute), { once: true });
        const status = newText('div', '', 'home-status');
        status.setAttribute('role', 'alert');
        status.append(document.createTextNode('暫時未能載入探索頁面。'), retry);
        root.replaceChildren(status);
        return null;
      });
  }
  return discoverPromise;
}

function enterDiscover(route) {
  ensureDiscover(route);
  if (route.focusId) {
    history.replaceState(history.state, '', '#discover');
    byId('app-content').scrollTop = 0;
  }
}

function ensureInsights(route = null) {
  if (insightsView) {
    if (route) insightsView.setRoute(route);
    return Promise.resolve(insightsView);
  }
  if (route) pendingInsightsRoute = route;
  if (!insightsPromise) {
    const root = byId('insights-root');
    root.replaceChildren(buildModuleSkeleton('insights'));
    const initialDashboard = !route?.species && !['outliers', 'waiting', 'flow'].includes(route?.tab)
      ? readWhileModuleLoads('/api/dashboard', { include_districts: false }) : null;
    insightsPromise = Promise.all([
      loadModule('./insights.js'),
      ensureStylesheet('/static/insights.css', 'waiting-for-home-insights-css'),
    ])
      .then(([{ mountInsights }]) => {
        root.replaceChildren();
        insightsView = mountInsights(root, {
          api, openProfile: id => openProfile(id), initialDashboard, initialRoute: pendingInsightsRoute || {},
          onRouteChange({ tab, species }) {
            if (screen !== 'insights') return;
            const params = new URLSearchParams({ tab });
            if (species) params.set('species', species);
            history.replaceState(history.state, '', '#insights?' + params);
          },
        });
        pendingInsightsRoute = null;
        return insightsView;
      })
      .catch(() => {
        insightsPromise = null;
        const retry = newText('button', '重試');
        retry.type = 'button';
        retry.addEventListener('click', () => ensureInsights(pendingInsightsRoute), { once: true });
        const status = newText('div', '', 'home-status');
        status.setAttribute('role', 'alert');
        status.append(document.createTextNode('暫時未能載入數據看板。'), retry);
        root.replaceChildren(status);
        return null;
      });
  }
  return insightsPromise;
}

function showHeroPets(overview = {}) {
  const legacy = overview.hero_waiting;
  for (const [species, label] of [['cat', '貓咪'], ['dog', '狗狗']]) {
    const pet = overview.hero_pets?.[species] ?? (legacy?.species === species ? legacy : null);
    const button = byId(`hero-${species}-btn`);
    const image = button.querySelector('img');
    const source = previewPhotoUrl(pet?.photo_url, 'thumb');
    const hasProfile = validId(pet?.id);
    const name = pet?.name || label;
    button.querySelector('.hero-pet-name').textContent = name;
    button.setAttribute('aria-label', hasProfile ? `查看${label} ${name} 的動物檔案` : `探索待領養${label}`);
    button.dataset.listingId = hasProfile ? pet.id : '';
    button.onclick = hasProfile ? () => openProfile(pet.id) : () => goTo('discover?species=' + species);
    image.hidden = true;
    if (source) {
      image.onload = () => {
        image.hidden = false;
        if (screen === 'home') play(image, [{opacity: 0}, {opacity: 1}]);
      };
      image.onerror = () => { image.hidden = true; };
      image.src = source;
    } else {
      image.removeAttribute('src');
    }
    if (hasProfile) prefetchAnimal(pet.id);
  }
}

function showMonthlyAdoptions(overview, format) {
  const link = byId('overview-trend-link');
  const copy = byId('overview-report-copy');
  const month = overview.latest_monthly_adoption;
  if (month) {
    link.href = '#insights?tab=trend';
    const time = newText('time', `${month.period.slice(0, 4)} 年 ${month.month} 月`);
    time.dateTime = month.period;
    const counted = month.cat == null ? '狗狗' : month.dog == null ? '貓咪' : '毛孩';
    copy.replaceChildren(time, `，${month.publisher}錄得 `,
      newText('strong', format(month.total)), ` 隻${counted}獲領養。`);
  } else {
    link.href = '#insights?tab=map';
    copy.replaceChildren('各狀態檔案來自 ', newText('strong', format(overview.organisation_count)), ' 間機構 · 已收錄 ',
      newText('strong', format(overview.centre_count)), ' 處實體中心');
  }
  link.removeAttribute('aria-label');
}

async function loadHome() {
  const feedback = byId('home-status');
  const totalsSection = byId('home-totals');
  const storySection = byId('home-story');
  feedback.replaceChildren();
  totalsSection.hidden = false;
  totalsSection.dataset.loading = 'true';
  totalsSection.setAttribute('aria-busy', 'true');
  storySection.hidden = false;
  storySection.dataset.loading = 'true';
  storySection.setAttribute('aria-busy', 'true');
  showHeroPets();

  try {
    const overviewRequest = api.get('/api/overview', { include_swipe_start: true });
    homeOverviewAt = Date.now();
    homeOverview = overviewRequest.catch(() => null);
    const overview = await overviewRequest;
    const fmt = n => (typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('zh-HK') : '—');
    const cats = overview.counts.cat ?? 0;
    const dogs = overview.counts.dog ?? 0;
    const speciesTotal = cats + dogs;
    const total = overview.total_listed ?? speciesTotal;
    const catShare = speciesTotal ? cats / speciesTotal * 100 : 0;
    const dogShare = speciesTotal ? dogs / speciesTotal * 100 : 0;
    const roundedCatShare = Math.round(catShare);

    byId('total-count').textContent = fmt(total);
    byId('cats-count').textContent = fmt(cats);
    byId('dogs-count').textContent = fmt(dogs);
    byId('cats-stat').setAttribute('aria-label', `貓咪 ${fmt(cats)} 則檔案，查看等待數據`);
    byId('dogs-stat').setAttribute('aria-label', `狗狗 ${fmt(dogs)} 則檔案，查看等待數據`);
    const edition = overview.release_date ? `${overview.release_date} 版 · ` : '';
    byId('overview-ratio-copy').textContent = speciesTotal
      ? `${edition}貓咪檔案佔 ${roundedCatShare}% · 狗狗佔 ${100 - roundedCatShare}%`
      : '本期暫無待領養貓狗檔案。';
    byId('cats-ratio').style.width = `${catShare}%`;
    byId('dogs-ratio').style.width = `${dogShare}%`;
    byId('cats-ratio').hidden = !cats;
    byId('dogs-ratio').hidden = !dogs;
    showMonthlyAdoptions(overview, fmt);
    delete totalsSection.dataset.loading;
    totalsSection.removeAttribute('aria-busy');
    revealTotals(totalsSection, [[byId('total-count'),total],[byId('cats-count'),cats],[byId('dogs-count'),dogs]], fmt);

    showHeroPets(overview);

    const story = overview.featured;
    if (story && validId(story.id)) {
      const storyPhoto = byId('story-photo');
      storyPhoto.parentElement.querySelector('.wfh-pet-symbol')?.remove();
      storyPhoto.after(petSymbol(story.species));
      storyPhoto.hidden = !photoUrl(story.photo_url);
      if (!storyPhoto.hidden) {
        storyPhoto.alt = `${story.name} 的機構照片`;
        storyPhoto.onerror = () => { storyPhoto.hidden = true; };
        storyPhoto.loading = 'lazy';
        storyPhoto.src = previewPhotoUrl(story.photo_url, 'thumb');
      }
      const shortStatus = label => (label || '').replace(/^官網列為/, '');
      byId('story-name').textContent = [story.name, shortStatus(story.status_label)].filter(Boolean).join(' · ');
      byId('story-organisation').textContent = story.organisation;
      const first = story.observations?.[0];
      const last = story.observations?.at(-1);
      byId('story-timeline').textContent = first !== last && first?.date && last?.date
        ? `${first.date.slice(5)} ${shortStatus(first.status_label)} → ${last.date.slice(5)} ${shortStatus(last.status_label)}` : '';
      const interval = first?.date && last?.date && first.date !== last.date && story.span_days
        ? `兩次官網觀察相隔 ${fmt(story.span_days)} 天。` : '';
      byId('story-wait-copy').textContent = interval + '查看等待數據';
      byId('story-button').disabled = false;
      byId('story-button').dataset.listingId = story.id;
      byId('story-button').onclick = () => openProfile(story.id);
      delete storySection.dataset.loading;
      storySection.removeAttribute('aria-busy');
      storySection.hidden = false;
      prefetchAnimal(story.id);
    } else {
      delete storySection.dataset.loading;
      storySection.removeAttribute('aria-busy');
      storySection.hidden = true;
    }
  } catch {
    delete totalsSection.dataset.loading;
    totalsSection.removeAttribute('aria-busy');
    totalsSection.hidden = true;
    delete storySection.dataset.loading;
    storySection.removeAttribute('aria-busy');
    storySection.hidden = true;
    const retry = newText('button', '重試');
    retry.type = 'button';
    retry.addEventListener('click', loadHome, { once: true });
    feedback.replaceChildren(document.createTextNode('暫時未能讀取領養資料。'), retry);
  }
}

let savedOwner;
function refreshSaved(entering = false) {
  const target = byId('saved-list');
  const items = favorites();
  const owner = account.getUser()?.id;
  const visible = screen === 'saved' && motionEnabled() && !document.querySelector('dialog[open]');
  const old = new Map();
  if (owner && owner === savedOwner) {
    for (const card of target.querySelectorAll('.saved-card:not([data-removing])')) {
      old.set(card.dataset.listingId, {card, rect: visible && !entering ? card.getBoundingClientRect() : null});
    }
  }
  savedOwner = owner;
  const records = [...items].reverse().map(item => old.get(item.id)?.card || createSavedCard(item));
  const previousFocus = target.contains(document.activeElement) ? document.activeElement : null;
  const focusedCard = previousFocus?.closest('.saved-card');
  const index = focusedCard ? Array.from(target.children).indexOf(focusedCard) : -1;
  target.replaceChildren(...records);
  byId('saved-count-note').textContent = items.length ? `共 ${items.length.toLocaleString('zh-HK')} 則檔案` : '';
  if (!items.length) {
    const box = newText('div', '', 'saved-empty');
    if (account.getUser()) {
      const start = newText('a', '去探索', 'app-action app-action-soft');
      start.href = '#discover';
      box.append(newText('p', '尚未收藏動物'), start);
    } else {
      const login = newText('button', '登入查看收藏', 'app-action app-action-soft');
      login.type = 'button';
      login.onclick = () => account.openLogin({ reason: '收藏' });
      box.append(newText('p', '登入後可查看你收藏的毛孩。'), login);
    }
    target.append(box);
  }
  if (index >= 0) {
    const fallback = records[Math.min(index, records.length - 1)]?.querySelector('.saved-remove') || target.querySelector('a, button');
    (previousFocus.isConnected ? previousFocus : fallback)?.focus({preventScroll:true});
  }
  if (!visible) return;
  const bounds = target.getBoundingClientRect();
  const placements = records.map(card => ({card, rect:card.getBoundingClientRect()}));
  let step = 0;
  for (const {card, rect} of placements) {
    const prior = old.get(card.dataset.listingId)?.rect;
    old.delete(card.dataset.listingId);
    if (rect.bottom < 0 || rect.top > innerHeight) continue;
    if (!prior) {
      play(card, [{opacity:0, translate:'0 9px'}, {opacity:1, translate:'0 0'}],
        {duration:230, delay:Math.min(step++, 6) * 35});
    } else if (Math.abs(prior.top - rect.top) > 1) {
      play(card, [{translate:'0 ' + (prior.top - rect.top) + 'px'}, {translate:'0 0'}], {duration:260, delay:60});
    }
  }
  for (const {card, rect} of old.values()) {
    if (!rect || rect.bottom < 0 || rect.top > innerHeight) continue;
    card.inert = true;
    card.dataset.removing = '';
    card.style.top = (rect.top - bounds.top) + 'px';
    card.style.width = rect.width + 'px';
    target.append(card);
    const exit = play(card, [{scale:1, opacity:1}, {scale:.90, opacity:0}], {duration:160});
    const remove = () => card.remove();
    exit.finished.then(remove,remove);
  }
}

function createSavedCard(item) {
  const record = newText('article', '', 'saved-card');
  record.dataset.listingId = item.id;
  const open = newText('button', '', 'saved-open');
  open.type = 'button';
  open.setAttribute('aria-label', `查看 ${item.name} 的動物檔案`);
  const fallback = () => {
    const symbol = petSymbol(item.species);
    symbol.classList.add('saved-image');
    return symbol;
  };
  const thumbnail = photoUrl(item.photo_url) ? newText('img', '', 'saved-image') : fallback();
  if (thumbnail.tagName === 'IMG') {
    thumbnail.src = previewPhotoUrl(item.photo_url, 'thumb');
    thumbnail.alt = '';
    thumbnail.loading = 'lazy';
    thumbnail.referrerPolicy = 'no-referrer';
    thumbnail.addEventListener('error', () => thumbnail.replaceWith(fallback()), { once: true });
  }
  const words = newText('span', '', 'saved-text');
  const species = { cat: '貓咪', dog: '狗狗' }[item.species];
  words.append(
    newText('strong', item.name),
    newText('small', [species, item.age_label, item.organisation].filter(Boolean).join(' · ')),
  );
  open.append(thumbnail, words);
  open.addEventListener('pointerenter', () => prefetchAnimal(item.id), { once: true });
  open.onclick = () => openProfile(item.id);
  const remove = newText('button', '移除', 'saved-remove');
  remove.type = 'button';
  remove.setAttribute('aria-label', `移除 ${item.name} 收藏`);
  remove.onclick = async () => {
    if (remove.getAttribute('aria-busy') === 'true') return;
    remove.setAttribute('aria-busy','true');
    try { await toggleSaved(item); }
    finally { remove.removeAttribute('aria-busy'); }
  };
  record.append(open, remove);
  return record;
}

function goTo(view) {
  if (location.hash === `#${view}`) navigate();
  else location.hash = view;
}

function parseHashAnimal(target) {
  if (!target.startsWith('animal=')) return '';
  try {
    const candidate = decodeURIComponent(target.slice(7));
    return validId(candidate) ? candidate : '';
  } catch {
    return '';
  }
}

function navigate(event) {
  const pageUrl = new URL(location.href);
  let target = pageUrl.hash.slice(1);
  let animal = '';
  let fromDeepLink = false;

  if (!screen) {
    const queryAnimal = pageUrl.searchParams.get('animal');
    const hashAnimal = parseHashAnimal(target);
    const resume = pageUrl.searchParams.get('resume');

    if (resume && views.includes(resume.split('?', 1)[0])) {
      target = resume;
      pageUrl.searchParams.delete('resume');
      pageUrl.hash = target;
      history.replaceState(history.state, '', pageUrl);
    }

    if (validId(queryAnimal)) {
      animal = queryAnimal;
      fromDeepLink = true;
      if (!target || hashAnimal) {
        target = hashAnimal ? 'discover' : 'home';
        pageUrl.hash = target;
        history.replaceState(history.state, '', pageUrl);
      }
    } else if (hashAnimal) {
      animal = hashAnimal;
      fromDeepLink = true;
      target = 'discover';
      pageUrl.searchParams.set('animal', animal);
      pageUrl.hash = target;
      history.replaceState(history.state, '', pageUrl);
    } else if (pageUrl.searchParams.has('animal')) {
      pageUrl.searchParams.delete('animal');
      history.replaceState(history.state, '', pageUrl);
    }
  } else {
    const hashAnimal = parseHashAnimal(target);
    if (hashAnimal) {
      animal = hashAnimal;
      target = screen;
      pageUrl.hash = screen;
      history.replaceState(history.state, '', pageUrl);
    }
  }

  const [view, query = ''] = target.split('?', 2);
  const params = new URLSearchParams(query);
  const next = views.includes(view) ? view : 'home';
  const rawSpecies = params.get('species');
  const species = ['', 'cat', 'dog'].includes(rawSpecies) ? rawSpecies : undefined;
  const hasTab = params.has('tab');
  const insightsRoute = next === 'insights' && (hasTab || params.has('species'))
    ? { tab: params.get('tab') || '', species: species ?? (hasTab ? '' : undefined) } : null;
  if (next === 'privacy-policy' && event?.oldURL && screen !== next) {
    byId('privacy-back').hash = new URL(event.oldURL).hash || '#home';
  }
  const focusId = next === 'discover' && validId(params.get('focus')) ? params.get('focus') : '';
  const returnSpecies = ['cat', 'dog'].includes(params.get('return_species')) ? params.get('return_species') : '';
  const route = {
    centreId: focusId ? '' : params.get('centre_id') || '',
    species: focusId ? '' : species || '',
    focusId,
    fromTab: params.get('from') === 'outliers' ? 'outliers' : '',
    returnSpecies,
  };
  const returning = next === 'insights' && screen === 'discover' && waitingOrigin?.hashes.includes(pageUrl.hash)
    ? waitingOrigin : null;
  if (next !== 'discover' || focusId) {
    verifyingFocusRoute = null;
    waitingOrigin = null;
    if (focusId && route.fromTab && screen === 'insights' &&
        byId('mi-tab-outliers')?.getAttribute('aria-selected') === 'true') {
      const back = new URLSearchParams({ tab: 'outliers' });
      if (returnSpecies) back.set('species', returnSpecies);
      waitingOrigin = {
        hashes: ['#insights?' + back, event?.oldURL && new URL(event.oldURL).hash],
        link: document.querySelector('.mi-wait-pet-card.is-selected .mi-wait-adopt-cta'),
      };
    }
  }

  if (next === screen) {
    if (animal) openProfile(animal, { fromDeepLink });
    else if (next === 'discover') enterDiscover(route);
    if (insightsRoute) {
      ensureInsights(insightsRoute);
      byId('app-content').scrollTop = 0;
    }
    return;
  }

  const content = byId('app-content');
  if (screen === 'insights') {
    byId('insights').querySelector('.mi-fullscreen-dialog[open]')?.close();
  }
  if (screen) scrollPositions.set(screen, content.scrollTop);
  const previous = screen;
  const intro = next === 'home' && !mounts.has(next) && !animal;
  if (previous) {
    stopMotion(byId(previous));
    latestProfileTicket++;
  }
  screen = next;
  if (screen !== 'discover') clearDiscoverWarmup();
  for (const viewName of views) byId(viewName).hidden = screen !== viewName;
  swipeView?.setActive();
  const activeTab = ['saved', 'privacy-policy'].includes(screen) ? 'account' : screen;
  for (const tab of document.querySelectorAll('[data-screen]')) {
    if (tab.dataset.screen === activeTab) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  if (!mounts.has(screen)) {
    mounts.add(screen);
    if (screen === 'home') loadHome();
  }
  if (screen === 'discover') {
    enterDiscover(route);
  } else if (screen === 'insights') {
    // A round trip from the chart resumes its selected animal and organisation.
    ensureInsights(returning ? null : insightsRoute);
  }
  content.scrollTop = (insightsRoute && !returning) || route.centreId || focusId ? 0 : scrollPositions.get(screen) || 0;
  if (returning?.link?.isConnected) returning.link.focus({ preventScroll: true });
  changeScreen(previous, screen, intro);
  if (screen === 'saved') refreshSaved(true);
  if (animal) openProfile(animal, { fromDeepLink });
}

byId('saved-guide-btn')?.addEventListener('click', openGuide);
document.querySelector('.explore-button').addEventListener('click', event => {
  if (!event.metaKey && !event.ctrlKey && !event.shiftKey) leaveTracks(event.currentTarget);
});

function updatePhoneClock() {
  const node = byId('iphone-time');
  if (!node || matchMedia('(display-mode: standalone)').matches) return;
  try {
    const now = new Date();
    const h = now.getHours();
    const m = String(now.getMinutes()).padStart(2, '0');
    node.textContent = `${h}:${m}`;
  } catch {
    node.textContent = '9:41';
  }
}

window.addEventListener('hashchange', navigate);
byId('group-logout').addEventListener('submit', clearSwipeSession);
new MutationObserver(records => {
  if (!records.some(({target}) => target.tagName === 'DIALOG')) return;
  if (document.querySelector('dialog[open]')) clearDiscoverWarmup();
  swipeView?.setActive();
}).observe(document.body, {subtree:true, attributes:true, attributeFilter:['open']});
window.addEventListener('pageshow', event => {
  if (event.persisted && gatedSession) location.reload();
});
account.view(byId('account-root'), byId('account-footer'));
for (const slot of document.querySelectorAll('[data-home-icon]')) {
  slot.innerHTML = ICONS[slot.dataset.homeIcon];
}
mountArticles(byId('home-articles'));
updatePhoneClock();
setInterval(updatePhoneClock, 30000);
updateGreeting();
refreshAccount();
navigate();

account.load().catch(() => {});

if ('serviceWorker' in navigator && !gatedSession) {
  const workers = navigator.serviceWorker;
  let pendingResources;
  function reportInitialResources() {
    if (gatedSession || !workers.controller) return;
    const claimedAt = performance.now();
    // A deep-link import can start before claim and finish afterwards.
    const report = entries => {
      if (gatedSession) return;
      const paths = entries.filter(entry => entry.startTime <= claimedAt && entry.name.startsWith(location.origin + '/static/'))
        .map(entry => entry.name.slice(location.origin.length));
      if (paths.length) workers.controller?.postMessage({ type: 'cache-visited-static', paths });
    };
    pendingResources?.disconnect();
    if (window.PerformanceObserver) {
      pendingResources = new PerformanceObserver(list => report(list.getEntries()));
      pendingResources.observe({entryTypes: ['resource']});
    }
    report(performance.getEntriesByType('resource'));
  }
  workers.addEventListener('controllerchange', reportInitialResources);
  if (workers.controller && !performance.getEntriesByType('navigation')[0]?.workerStart) reportInitialResources();
  const registerSw = () => { if (!gatedSession) workers.register('/sw.js').catch(() => {}); };
  if (document.readyState === 'complete') registerSw();
  else window.addEventListener('load', registerSw, { once: true });
}
