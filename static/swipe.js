import { createPetLoader, el, embeddedCover, ensureStylesheet, iconPill, makeButton, previewPhotoUrl, SWIPE_PAGE_SIZE, SWIPE_VIEW_MODE_KEY } from './dom.js?v=41.0&rev=4';
import { ICONS } from './icons.js?v=41.0&rev=4';
import { elapsedLabel } from './wait-labels.js?v=41.0&rev=4';

const SPECIES = [['', '全部'], ['cat', '貓咪'], ['dog', '狗狗']];
const STORY_AFTER_PETS = 8;
const UNDO_HOLD_MS = 1000;
const UNDO_FADE_MS = 2000;
const number = new Intl.NumberFormat('zh-HK');

function button(label, className, onClick) {
  return makeButton(className, label, onClick);
}

export function mountSwipe(root, { api, getOverview, getFocusedListing, openProfile, prefetchAnimal, isSaved, toggleSaved, onGuide, onShare, initialRoute = {}, initialPage = null }) {
  const scope = el('section', 'swipe-screen');
  scope.setAttribute('aria-label', '滑動探索領養');
  ensureStylesheet('/static/swipe.css', 'waiting-for-home-swipe-css').catch(() => {});

  const heading = el('header', 'swipe-heading');
  const titleBlock = el('div');
  titleBlock.append(el('h1', '', '探索'));

  const searchLabel = el('label', 'swipe-search');
  const search = document.createElement('input');
  const centreBar = el('div', 'swipe-centre');
  const centreLabel = el('strong', 'swipe-centre-name', '所選領養中心');
  const ageFilter = el('select');
  ageFilter.setAttribute('aria-label', '按年齡篩選中心檔案');
  for (const [value, label] of [['', '所有年齡'], ['young', '幼年'], ['adult', '成年'], ['senior', '高齡'], ['group', '成對／多隻'], ['unknown', '年齡未明或跨組']]) {
    ageFilter.add(new Option(label, value));
  }
  const clearCentre = el('a', '', '移除中心篩選');
  clearCentre.href = '#discover';
  centreBar.append(centreLabel, ageFilter, clearCentre);
  const originBar = el('div', 'swipe-origin-bar');
  originBar.hidden = true;
  const originBack = el('a', 'swipe-origin-back', '‹ 返回等待數據');
  const originText = el('span', 'swipe-origin-text');
  const originClose = iconPill(ICONS.close, '', 'swipe-origin-close', () => {
    originContext = null;
    originBar.hidden = true;
    (area.querySelector('.swipe-hit') || deckModeBtn).focus({preventScroll: true});
  });
  originClose.setAttribute('aria-label', '關閉等待數據提示');
  originBar.append(originBack, originText, originClose);
  const filterBar = el('div', 'swipe-filterbar');
  const filters = el('div', 'swipe-filters');
  const progress = el('span', 'swipe-progress');
  const areaWrap = el('div', 'swipe-area-wrap');
  const pageIssue = el('p', 'swipe-page-issue');
  pageIssue.hidden = true;
  pageIssue.append('暫時未能載入其餘檔案。', button('重試', 'swipe-chip', () => load()));
  const area = el('div');
  const undoToast = el('div', 'swipe-undo-toast');
  undoToast.setAttribute('role', 'status');
  undoToast.hidden = true;
  const undoText = el('span', 'swipe-undo-text', '');
  const undoBtn = iconPill(ICONS.undo, '復原', 'swipe-undo-btn', () => undoSkip());
  undoToast.append(undoText, undoBtn);
  areaWrap.append(area, undoToast);

  const actionDock = el('div', 'swipe-action-dock');
  actionDock.setAttribute('role', 'group');
  actionDock.setAttribute('aria-label', '卡片操作');
  actionDock.hidden = true;
  const skipButton = iconPill(ICONS.close, '', 'swipe-action-btn is-skip', () => move('left', area.querySelector('.swipe-card')));
  const saveButton = iconPill(ICONS.paw, '', 'swipe-action-btn is-save', () => move('right', area.querySelector('.swipe-card')));
  actionDock.append(skipButton, saveButton);
  const announced = el('div', 'swipe-visually-hidden');

  announced.setAttribute('aria-live', 'polite');
  progress.setAttribute('aria-live', 'polite');
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', '按物種篩選');

  search.type = 'search';
  search.maxLength = 100;
  search.placeholder = '搜尋名字、機構或地區';
  search.autocomplete = 'off';
  searchLabel.append(el('span', 'swipe-visually-hidden', search.placeholder), search);
  searchLabel.hidden = true;

  const searchToggle = iconPill(ICONS.search, '搜尋', 'swipe-pill-btn', () => {
    searchLabel.hidden = !searchLabel.hidden;
    searchToggle.setAttribute('aria-expanded', String(!searchLabel.hidden));
    if (!searchLabel.hidden) search.focus();
  });
  searchToggle.setAttribute('aria-expanded', 'false');

  let viewMode = 'deck';
  try {
    if (sessionStorage.getItem(SWIPE_VIEW_MODE_KEY) === 'grid') viewMode = 'grid';
  } catch {}
  let savedViewMode = viewMode;

  const modeSwitch = el('div', 'swipe-mode-switch');
  modeSwitch.setAttribute('role', 'group');
  modeSwitch.setAttribute('aria-label', '切換瀏覽模式');
  const deckModeBtn = iconPill(ICONS.deck, '滑卡', 'swipe-mode-btn', () => setViewMode('deck'));
  const gridModeBtn = iconPill(ICONS.grid, '列表', 'swipe-mode-btn', () => setViewMode('grid'));
  deckModeBtn.dataset.mode = 'deck';
  gridModeBtn.dataset.mode = 'grid';
  function syncModeButtons() {
    deckModeBtn.setAttribute('aria-pressed', String(viewMode === 'deck'));
    gridModeBtn.setAttribute('aria-pressed', String(viewMode === 'grid'));
  }
  syncModeButtons();
  modeSwitch.append(deckModeBtn, gridModeBtn);

  const headingActions = el('div', 'swipe-heading-actions');
  headingActions.append(modeSwitch);
  if (onGuide) {
    const guide = iconPill(ICONS.guide, '流程', 'swipe-pill-btn', onGuide);
    guide.setAttribute('aria-label', '領養流程指南');
    headingActions.append(guide);
  }
  headingActions.append(searchToggle);
  heading.append(titleBlock, headingActions);

  filterBar.append(filters, progress);
  scope.append(heading, centreBar, originBar, searchLabel, filterBar, pageIssue, areaWrap, actionDock, announced);
  root.replaceChildren(scope);

  let species = '', query = '', currentPage = 0, total = 0, nextIndex = 0;
  let swipedPetsCount = 0, showingStoryInterstitial = false, storyInterstitialShown = false;
  let storyReturnHash = '';
  let pinnedFocusId = '', originContext = null, animateFocusArrival = false;
  let items = [], skippedStack = [], busy = false, disposed = false, requestId = 0, error = null;
  let animating = false, saving = null, searchTimer, timer, undoTimer, undoFade;
  let gridContainer = null, gridFooter = null, gridRenderedCount = 0, gridRequestId = -1, moreObserver = null;
  const covers = new Map();
  let backgroundPage = 0;
  let seedRelease = null;
  let initialCoverPage = initialPage;
  let coverMs = 0, dwellMs = 0, pageMs = 0, missedInARow = 0;
  let shownId = '', shownAt = 0;

  // Weight recent observations so the buffer follows a change of connection or swipe pace.
  function recent(previous, sample) {
    return previous ? previous * 0.65 + sample * 0.35 : sample;
  }

  function deckIsVisible() {
    return !disposed && viewMode === 'deck' && !document.hidden && !root.closest('[hidden]') && !document.querySelector('dialog[open]');
  }

  function forgetCover(url, entry) {
    covers.delete(url);
    entry.image.onload = entry.image.onerror = null;
    if (entry.state === 'loading') entry.image.removeAttribute('src');
    entry.image.remove();
  }

  function releaseInitialCover() {
    const image = initialCoverPage?.coverImage;
    if (image && !image.complete) image.removeAttribute('src');
    initialCoverPage = null;
  }

  function getCover(url, priority) {
    const saved = covers.get(url);
    if (saved) return saved;
    const offered = initialCoverPage?.coverImage;
    const reuse = offered instanceof HTMLImageElement && offered.src === new URL(url, location.origin).href;
    const image = reuse ? offered : new Image();
    if (reuse) initialCoverPage = null;
    image.className = 'swipe-portrait';
    image.draggable = false;
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    image.fetchPriority = priority;
    const startedAt = performance.now();
    const entry = {image, state:'loading'};
    covers.set(url, entry);
    function settle(state) {
      if (covers.get(url) !== entry || entry.state !== 'loading') return;
      entry.state = state;
      // The first image may already have finished before this view was mounted.
      if (state === 'ready' && !reuse) coverMs = recent(coverMs, performance.now() - startedAt);
      updateCovers();
    }
    image.onload = () => {
      if (typeof image.decode === 'function') image.decode().then(() => settle('ready'), () => settle(image.naturalWidth ? 'ready' : 'error'));
      else settle('ready');
    };
    image.onerror = () => settle('error');
    if (!reuse) image.src = url;
    else if (image.complete) queueMicrotask(() => {
      if (covers.get(url) === entry) image.naturalWidth ? image.onload() : image.onerror();
    });
    return entry;
  }

  function updateCovers() {
    const item = items[nextIndex];
    const current = previewPhotoUrl(item?.photo_url, 'swipe');
    const visible = deckIsVisible();
    const connection = navigator.connection;
    const slow = /^(slow-2g|2g|3g)$/.test(connection?.effectiveType || '');
    const maxAhead = connection?.saveData ? 0 : (slow ? 2 : 4);
    const upcoming = items.slice(nextIndex + 1, nextIndex + 1 + maxAhead).map(row => previewPhotoUrl(row.photo_url, 'swipe')).filter(Boolean);
    // Aim to cover one transfer time plus one spare card, within the device's limit.
    const measuredLead = coverMs && dwellMs ? Math.ceil(coverMs / dwellMs) : 0;
    const needed = Math.max(measuredLead || maxAhead, missedInARow);
    const target = Math.min(maxAhead, needed + 1);
    const previous = items.slice(Math.max(0, nextIndex - 2), nextIndex).map(row => previewPhotoUrl(row.photo_url, 'swipe'));
    if (!visible || !item) shownId = '';
    if (!visible && initialCoverPage?.coverImage) releaseInitialCover();
    for (const [url, entry] of covers) {
      const inWindow = url === current || upcoming.includes(url) || (entry.state === 'ready' && previous.includes(url));
      if (!inWindow || (!visible && entry.state === 'loading')) forgetCover(url, entry);
    }
    if (!visible || !item) return;
    const card = area.querySelector('.swipe-card');
    if (card?.dataset.listingId !== item.id) return;
    if (shownId !== item.id) {
      shownId = item.id;
      shownAt = performance.now();
    }
    const fallingBehind = missedInARow >= 2 || measuredLead >= 2;
    const limit = connection?.saveData || (slow && !fallingBehind) ? 1 : 2;
    // Keep useful in-flight transfers, except when a nearer foreground request needs their slot.
    const currentNeedsSlot = current && (!covers.has(current) || covers.get(current).state === 'loading');
    let inFlight = currentNeedsSlot ? 1 : 0;
    for (const url of new Set(upcoming)) {
      const entry = covers.get(url);
      if (url === current || entry?.state !== 'loading') continue;
      if (inFlight < limit) inFlight++;
      else forgetCover(url, entry);
    }
    if (current) {
      const entry = getCover(current, 'high');
      const photoBox = card.querySelector('.pet-photo');
      const cover = photoBox.querySelector('.swipe-cover');
      entry.image.fetchPriority = 'high';
      if (entry.image.parentNode !== photoBox) {
        entry.image.alt = `${item.name} 的待領養相片`;
        photoBox.insertBefore(entry.image, cover);
      }
      cover.classList.toggle('swipe-image-ready', entry.state === 'ready');
      if (entry.state === 'error' && !photoBox.querySelector('.swipe-photo-retry')) {
        const failure = el('span', 'swipe-cover-label', '相片暫時未能載入');
        cover.querySelector('.wfh-pet-loader')?.replaceWith(failure);
        const retry = button('重試相片', 'swipe-photo-retry', () => {
          forgetCover(current, entry);
          retry.remove();
          failure.replaceWith(createPetLoader(item.species, '相片載入中…'));
          updateCovers();
        });
        photoBox.append(retry);
      }
    }
    const gap = upcoming.findIndex(url => covers.get(url)?.state !== 'ready');
    const readyRun = gap < 0 ? upcoming.length : gap;
    // Refill promptly when the next cards aren't decoded. With enough stock, top up one at a time.
    const slots = readyRun >= needed ? 1 : limit;
    const queue = upcoming.slice(0, target);
    if (fallingBehind && queue.length > 1) {
      // When a cover takes several swipes, give one future card enough lead time to finish.
      // Keep the immediate next card first whenever both slots are available.
      const lead = Math.min(queue.length, Math.max(2, measuredLead, missedInARow));
      const [future] = queue.splice(lead - 1, 1);
      queue.splice(inFlight < slots - 1 ? 1 : 0, 0, future);
    }
    for (const url of queue) {
      if (inFlight >= slots) break;
      if (!covers.has(url)) {
        const priority = url === upcoming[0] && covers.get(current)?.state === 'ready' ? 'auto' : 'low';
        getCover(url, priority);
        inFlight++;
      }
    }
  }
  document.addEventListener('visibilitychange', updateCovers);
  navigator.connection?.addEventListener?.('change', updateCovers);

  function disconnectObserver() {
    if (moreObserver) {
      moreObserver.disconnect();
      moreObserver = null;
    }
  }

  function applyViewMode(nextMode) {
    viewMode = nextMode;
    syncModeButtons();
    if (viewMode === 'grid') {
      showingStoryInterstitial = false;
      hideUndoToast();
    }
    else if (!seedRelease && nextIndex >= items.length && items.length > 0) nextIndex = items.length - 1;
  }

  function setViewMode(nextMode) {
    if (nextMode !== 'deck' && nextMode !== 'grid') return;
    if (savedViewMode !== nextMode) {
      savedViewMode = nextMode;
      try { sessionStorage.setItem(SWIPE_VIEW_MODE_KEY, savedViewMode); } catch {}
    }
    if (viewMode === nextMode) return;
    applyViewMode(nextMode);
    announced.textContent = viewMode === 'grid' ? '已切換至網格列表模式' : '已切換至滑卡模式';
    render();
  }
  let routeCentre = '', routeSpecies = '';
  let plainSettings = { species: '', query: '', searchOpen: false };

  function hideUndoToast() {
    clearTimeout(undoTimer);
    undoToast.hidden = true;
    undoFade?.cancel();
    undoFade = null;
  }

  function showUndoToast(item) {
    hideUndoToast();
    undoText.textContent = `已略過 ${item.name}`;
    undoBtn.setAttribute('aria-label', `復原已略過的 ${item.name}`);
    undoToast.hidden = false;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      undoFade = undoToast.animate?.([{ opacity: 1 }, { opacity: 0 }], {
        delay: UNDO_HOLD_MS, duration: UNDO_FADE_MS, easing: 'linear', fill: 'forwards',
      });
    }
    undoTimer = setTimeout(hideUndoToast, UNDO_HOLD_MS + UNDO_FADE_MS);
  }

  function undoSkip() {
    if (animating || saving || showingStoryInterstitial || !skippedStack.length) return;
    const refocus = document.activeElement === undoBtn;
    const last = skippedStack.pop();
    hideUndoToast();
    shownId = '';
    nextIndex = last.index;
    swipedPetsCount = Math.max(0, swipedPetsCount - 1);
    announced.textContent = `已復原 ${last.item.name}`;
    render();
    if (refocus) area.querySelector('.swipe-hit')?.focus({ preventScroll: true });
  }

  const chips = new Map();
  for (const [value, label] of SPECIES) {
    const chip = iconPill(ICONS[value || 'doublePaw'], value ? '' : label, value ? 'swipe-chip is-icon' : 'swipe-chip', () => {
      if (species === value) return;
      species = value;
      chips.forEach((c, choice) => c.setAttribute('aria-pressed', String(choice === value)));
      start(true);
    });
    chip.setAttribute('aria-label', label);
    chip.title = label;
    chip.setAttribute('aria-pressed', String(value === species));
    chips.set(value, chip);
    filters.append(chip);
  }

  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const value = search.value.trim();
      if (query === value) return;
      query = value;
      start();
    }, 260);
  });
  ageFilter.addEventListener('change', () => start());

  function setRoute(route = {}, first = false) {
    const focusId = route.focusId || '';
    const resumeHash = storyReturnHash;
    storyReturnHash = '';
    const centre = !focusId && route.centreId || '';
    const selected = !focusId && ['cat', 'dog'].includes(route.species) ? route.species : '';
    if (focusId) {
      applyViewMode('deck');
      plainSettings = { species: '', query: '', searchOpen: false };
    } else {
      const refresh = originContext !== null || viewMode !== savedViewMode;
      originContext = null;
      originBar.hidden = true;
      if (viewMode !== savedViewMode) applyViewMode(savedViewMode);
      const resumeStory = resumeHash && !centre && !selected && location.hash === '#discover';
      if (resumeStory || (!first && centre === routeCentre && selected === routeSpecies)) {
        // A return from a story keeps the deck and filters that opened it.
        if (resumeStory) history.replaceState(history.state, '', resumeHash);
        if (refresh) render();
        return;
      }
    }
    if (centre && !routeCentre) {
      plainSettings = { species, query: search.value.trim(), searchOpen: !searchLabel.hidden };
    }
    clearTimeout(searchTimer);
    routeCentre = centre;
    routeSpecies = selected;
    species = selected || (centre ? '' : plainSettings.species);
    query = centre ? '' : plainSettings.query;
    search.value = query;
    searchLabel.hidden = centre ? true : !plainSettings.searchOpen;
    searchToggle.setAttribute('aria-expanded', String(!searchLabel.hidden));
    ageFilter.value = '';
    centreBar.hidden = !centre;
    centreLabel.textContent = '所選領養中心';
    chips.forEach((chip, choice) => chip.setAttribute('aria-pressed', String(choice === species)));
    start(false, focusId ? route : null);
  }

  function start(transition = false, focusRoute = null) {
    pinnedFocusId = focusRoute?.focusId || '';
    animateFocusArrival = Boolean(pinnedFocusId);
    originContext = null;
    if (focusRoute?.fromTab === 'outliers') {
      storyInterstitialShown = true;
      const params = new URLSearchParams({ tab: 'outliers' });
      if (focusRoute.returnSpecies) params.set('species', focusRoute.returnSpecies);
      originContext = { focusedId: pinnedFocusId, name: '', returnSpecies: focusRoute.returnSpecies, returnHash: '#insights?' + params };
    }
    originBar.hidden = !originContext;
    showingStoryInterstitial = false;
    requestId += 1;
    if (requestId > 1) releaseInitialCover();
    seedRelease = null;
    backgroundPage = 0;
    shownId = '';
    dwellMs = 0;
    missedInARow = 0;
    for (const [url, entry] of covers) forgetCover(url, entry);
    const active = requestId;
    const current = area.querySelector('.swipe-card');
    clearTimeout(timer);
    saving = null;
    animating = false;
    busy = false;
    if (transition && current && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      animating = true;
      current.style.transform = '';
      current.dataset.exit = 'filter';
      timer = setTimeout(() => {
        if (!disposed && active === requestId) reset();
      }, 210);
      return;
    }
    reset();
  }

  function reset() {
    currentPage = 0;
    nextIndex = 0;
    total = 0;
    items = [];
    skippedStack = [];
    gridContainer = null;
    gridFooter = null;
    gridRenderedCount = 0;
    gridRequestId = -1;
    disconnectObserver();
    hideUndoToast();
    animating = false;
    error = null;
    load();
  }

  async function load(background = false) {
    if (busy || disposed) return;
    const active = requestId;
    busy = true;
    error = null;
    const previousLength = items.length;
    let mayShowSeed = true, keepCard = false;
    if (!background) render();
    try {
      const requestedPage = currentPage + 1;
      const firstPage = initialPage;
      initialPage = null;
      const reuseFirstPage = firstPage && requestedPage === 1 && !ageFilter.value && !query
        && firstPage.centreId === routeCentre && firstPage.species === species;
      if (!pinnedFocusId && reuseFirstPage && firstPage.seed && !species && !routeCentre && viewMode === 'deck') {
        function showSeed(seed) {
          if (!mayShowSeed || disposed || requestId !== active || currentPage || items.length ||
              typeof seed?.release_date !== 'string' || !seed.release_date || !Array.isArray(seed.items) ||
              seed.items.length < 1 || seed.items.length > 2 || !Number.isInteger(seed.total) || seed.total < seed.items.length ||
              !seed.items.every(row => typeof row?.id === 'string' && row.id.length > 0) ||
              new Set(seed.items.map(row => row.id)).size !== seed.items.length) return;
          seedRelease = seed.release_date;
          items = [...seed.items];
          total = seed.total;
          render();
        }
        if (typeof firstPage.seed.then === 'function') Promise.resolve(firstPage.seed).then(showSeed, () => {});
        else showSeed(firstPage.seed);
      }
      const requestedAt = performance.now();
      const pageRequest = reuseFirstPage ? firstPage.promise : api.get('/api/listings', {
        species,
        centre_id: routeCentre,
        age_key: ageFilter.value,
        q: query,
        status: 'listed',
        page: requestedPage,
        page_size: SWIPE_PAGE_SIZE,
        include_previews: true,
      });
      let data;
      if (pinnedFocusId && requestedPage === 1) {
        const cachedFocus = items[0]?.id === pinnedFocusId ? items[0] : null;
        const initialFocus = reuseFirstPage && firstPage.focusId === pinnedFocusId && firstPage.focusPromise;
        const focusRequest = cachedFocus || initialFocus || (getFocusedListing
          ? getFocusedListing({ focusId: pinnedFocusId, fromTab: originContext ? 'outliers' : '', returnSpecies: originContext?.returnSpecies })
          : api.get('/api/listings/' + encodeURIComponent(pinnedFocusId)));
        const [page, detail] = await Promise.allSettled([pageRequest, focusRequest]);
        if (disposed || active !== requestId) return;
        if (detail.status === 'rejected' && detail.reason?.status === 401) throw detail.reason;
        if (page.status === 'rejected' && page.reason?.status === 401) throw page.reason;
        const row = page.status === 'fulfilled' ? page.value?.items.find(item => item.id === pinnedFocusId) : null;
        const detailItem = detail.status === 'fulfilled' ? detail.value : null;
        const focused = detailItem && row ? { ...row, ...detailItem } : (detailItem || row);
        if (focused?.id !== pinnedFocusId || (focused.status && focused.status !== 'listed')) {
          throw new Error('暫時無法顯示所選毛孩的待領養檔案。');
        }
        if (page.status === 'fulfilled' && !page.value.total) throw new Error('目前的待領養名錄沒有這則檔案。');
        if (originContext) originContext.name = focused.name;
        // Keep the target usable if only the catalogue request failed. On retry,
        // preserve the reader's index so swiping it away cannot show it twice.
        items = [focused];
        if (page.status === 'rejected') throw page.reason;
        data = page.value;
      } else {
        data = await pageRequest;
      }
      if (disposed || active !== requestId) return;
      if (!reuseFirstPage) pageMs = recent(pageMs, performance.now() - requestedAt);
      currentPage = requestedPage;
      if (requestedPage === 1 && seedRelease) {
        const same = seedRelease === data.release_date && total === data.total &&
          items.every((row, index) => row.id === data.items[index]?.id);
        if (same) {
          keepCard = viewMode === 'deck' && area.querySelector('.swipe-card')?.dataset.listingId === data.items[nextIndex]?.id && !!data.items[nextIndex];
        } else {
          clearTimeout(timer);
          animating = false;
          saving = null;
          nextIndex = 0;
          skippedStack = [];
          hideUndoToast();
          gridContainer = null;
        }
        seedRelease = null;
        items = [...data.items];
      } else {
        const incoming = pinnedFocusId ? data.items.filter(row => row.id !== pinnedFocusId) : data.items;
        items.push(...incoming);
      }
      total = data.total;
      if (routeCentre && data.items[0]?.centre_name) centreLabel.textContent = data.items[0].centre_name;
      if (!data.items.length && nextIndex > 0) total = nextIndex;
    } catch (failure) {
      if (disposed || active !== requestId) return;
      if (!background || nextIndex >= previousLength) error = failure instanceof Error ? failure.message : '請再試一次。';
    } finally {
      mayShowSeed = false;
      if (!disposed && active === requestId) {
        busy = false;
        if (keepCard || (background && viewMode === 'deck' && nextIndex < previousLength)) updateCovers();
        else render();
      }
    }
  }

  function showSavePaws() {
    const burst = el('span', 'swipe-paw-trail');
    burst.setAttribute('aria-hidden', 'true');
    for (const angle of [-65, -39, -13, 13, 39, 65]) {
      const paw = el('span', 'swipe-paw-burst');
      paw.style.setProperty('--paw-angle', angle + 'deg');
      paw.innerHTML = ICONS.paw;
      burst.append(paw);
    }
    saveButton.append(burst);
    // A hidden dock can cancel CSS animation events when the final card leaves.
    setTimeout(() => burst.remove(), 550);
  }

  function depart(direction, item, card) {
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const departedIndex = nextIndex;
    if (shownId === item.id && deckIsVisible()) {
      dwellMs = recent(dwellMs, performance.now() - shownAt);
      const cover = covers.get(previewPhotoUrl(item.photo_url, 'swipe'));
      missedInARow = cover?.state === 'loading' ? missedInARow + 1 : 0;
    }
    announced.textContent = direction === 'right' ? `已收藏 ${item.name}` : `已略過 ${item.name}`;
    if (direction === 'left') {
      skippedStack.push({ index: departedIndex, item });
    } else {
      hideUndoToast();
      if (!reducedMotion && deckIsVisible()) showSavePaws();
    }
    animateExit(card, direction, () => {
      nextIndex += 1;
      swipedPetsCount += 1;
      if (viewMode === 'deck' && swipedPetsCount === STORY_AFTER_PETS && !storyInterstitialShown && nextIndex < total) {
        showingStoryInterstitial = true;
        hideUndoToast();
      }
      if (nextIndex === items.length && nextIndex < total && !busy) load();
      else render();
      if (direction === 'left' && viewMode === 'deck' && !showingStoryInterstitial) showUndoToast(item);
    });
  }

  function animateExit(card, direction, finish) {
    animating = true;
    card.dataset.exit = direction;
    card.style.transform = `translateX(${direction === 'right' ? '110%' : '-110%'}) rotate(${direction === 'right' ? 14 : -14}deg)`;
    const active = requestId;
    timer = setTimeout(() => {
      if (disposed || active !== requestId) return;
      animating = false;
      finish();
    }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220);
  }

  function returnCard(card) {
    card.dataset.returning = 'true';
    card.style.transform = '';
    const r = card.querySelector('.swipe-reaction');
    if (r) r.style.opacity = '0';
  }

  function syncSavedBadge(item, card) {
    const saved = isSaved(item.id);
    saveButton.classList.toggle('is-active', saved);
    const badge = card?.querySelector('.pet-saved-tag');
    if (badge) badge.hidden = !saved;
  }

  async function changeSaved(item, card) {
    if (animating || saving) return;
    const active = { request: requestId, index: nextIndex };
    saving = active;
    returnCard(card);
    let result = null;
    try {
      result = await toggleSaved(item);
    } catch {
      if (saving === active) announced.textContent = '暫時未能更新收藏。';
    } finally {
      if (saving === active) saving = null;
    }
    if (disposed || viewMode !== 'deck' || active.request !== requestId || active.index !== nextIndex || item.id !== items[nextIndex]?.id) return;
    if (result === true) depart('right', item, card);
    else {
      if (result === false) announced.textContent = `已取消收藏 ${item.name}`;
      syncSavedBadge(item, card);
    }
  }

  function move(direction, card) {
    const item = items[nextIndex];
    if (animating || showingStoryInterstitial || viewMode !== 'deck' || !item || !card) return;
    if (saving) {
      returnCard(card);
      return;
    }
    if (direction === 'right' && !isSaved(item.id)) changeSaved(item, card);
    else depart(direction, item, card);
  }

  function cardFor(item) {
    const deck = el('div', 'swipe-stage');
    const card = el('article', 'swipe-card');
    card.dataset.listingId = item.id;

    const hit = button('', 'swipe-hit', () => {
      if (animating || saving) return;
      openProfile(item.id);
    });
    hit.setAttribute('aria-label', `查看 ${item.name} 的完整檔案，左方向鍵略過，右方向鍵收藏`);
    hit.addEventListener('keydown', event => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        move('left', card);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        move('right', card);
      }
    });

    const photoBox = el('div', 'pet-photo');
    const savedTag = el('span', 'pet-saved-tag');
    savedTag.innerHTML = `${ICONS.bookmark}<span>已收藏</span>`;
    photoBox.append(savedTag);
    const cover = el('div', 'swipe-cover');
    const photo = previewPhotoUrl(item.photo_url, 'swipe');
    if (photo) {
      cover.append(createPetLoader(item.species, '相片載入中…'));
    } else {
      const pawHolder = el('span');
      pawHolder.innerHTML = ICONS.paw;
      cover.append(pawHolder, el('span', 'swipe-cover-label', '暫無機構相片'));
    }
    const preview = embeddedCover(item);
    if (preview) {
      const image = el('img', 'swipe-inline-preview');
      image.alt = `${item.name} 的待領養相片預覽`;
      image.draggable = false;
      image.onload = () => cover.classList.add('swipe-preview-ready');
      image.onerror = () => image.remove();
      image.src = preview;
      cover.append(image);
    }

    photoBox.append(cover, el('div', 'photo-scrim'));

    if (onShare) {
      const shareBtn = iconPill(ICONS.share, '分享', 'pet-share-btn', event => {
        event.stopPropagation();
        if (animating || saving) return;
        onShare(item);
      });
      shareBtn.setAttribute('aria-label', `分享 ${item.name} 的資料卡`);
      photoBox.append(shareBtn);
    }

    const details = el('div', 'pet-details');
    const titleRow = el('div', 'pet-title-row');
    const titleMain = el('div', 'pet-title-main');
    const metaText = [item.age_label, item.breed].filter(Boolean).join(' · ');
    titleMain.append(el('h2', '', item.name));
    if (item.species === 'cat' || item.species === 'dog' || metaText) {
      const metaLine = el('p', 'pet-meta-line');
      if (item.species === 'cat' || item.species === 'dog') {
        const iconSpan = el('span', `pet-species-icon is-${item.species}`);
        iconSpan.innerHTML = ICONS[item.species];
        iconSpan.setAttribute('aria-label', item.species === 'cat' ? '貓咪' : '狗狗');
        metaLine.append(iconSpan);
      }
      if (metaText) metaLine.append(el('span', '', metaText));
      titleMain.append(metaLine);
    }
    titleRow.append(titleMain);

    if (item.sex_key === 'male' || item.sex_key === 'female') {
      const isMale = item.sex_key === 'male';
      const sexBadge = el('span', `sex-badge ${isMale ? 'sex-male' : 'sex-female'}`, isMale ? '♂' : '♀');
      sexBadge.setAttribute('aria-label', isMale ? '雄性' : '雌性');
      titleRow.append(sexBadge);
    }
    details.append(titleRow);

    const orgLine = [item.organisation, item.centre_name].filter(Boolean);
    const uniqueOrg = orgLine.length === 2 && orgLine[1].includes(orgLine[0]) ? [orgLine[1]] : orgLine;
    if (uniqueOrg.length) {
      details.append(el('p', 'pet-org-line', uniqueOrg.join(' · ')));
    }

    if (item.description) {
      details.append(el('p', 'pet-excerpt', item.description));
    }

    const reaction = el('div', 'swipe-reaction');
    reaction.setAttribute('aria-hidden', 'true');

    card.append(photoBox, details, hit, reaction);
    syncSavedBadge(item, card);

    const stack = el('div', 'swipe-stack');
    stack.setAttribute('aria-hidden', 'true');
    const following = embeddedCover(items[nextIndex + 1]);
    if (following) {
      const image = document.createElement('img');
      image.alt = '';
      image.decoding = 'async';
      image.addEventListener('error', () => image.remove(), { once: true });
      image.src = following;
      stack.append(image);
    }
    deck.append(stack, card);
    bindDrag(card, direction => move(direction, card), reaction);
    return { card, deck };
  }

  function bindDrag(card, leave, reaction = null) {
    let gesture = null;
    let ignoredClick = false;
    card.addEventListener('click', event => {
      if (event.detail && ignoredClick) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, true);
    card.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || animating || saving) return;
      ignoredClick = false;
      if (event.target.closest('a, button:not(.swipe-hit)')) return;
      card.dataset.returning = 'false';
      gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, active: false };
    });
    card.addEventListener('pointermove', event => {
      if (!gesture || event.pointerId !== gesture.id) return;
      const x = event.clientX - gesture.x;
      const y = event.clientY - gesture.y;
      if (!gesture.active && (Math.abs(x) < 11 || Math.abs(y) > Math.abs(x))) return;
      if (!gesture.active) {
        gesture.active = true;
        ignoredClick = true;
        card.dataset.dragging = 'true';
        card.setPointerCapture(event.pointerId);
      }
      card.style.transform = `translate(${x}px, ${y * 0.16}px) rotate(${Math.max(-16, Math.min(16, x / 13))}deg)`;
      if (reaction) {
        reaction.textContent = x < 0 ? '略過' : '收藏';
        reaction.dataset.side = x < 0 ? 'left' : 'right';
        reaction.style.opacity = String(Math.min(1, Math.abs(x) / 94));
      }
    });
    // A browser fling after a handled horizontal drag can consume the user's next tap.
    card.addEventListener('touchmove', event => {
      if (gesture?.active && event.cancelable) event.preventDefault();
    }, { passive: false });
    const end = (event, cancelled) => {
      if (!gesture || event.pointerId !== gesture.id) return;
      const x = event.clientX - gesture.x;
      const ready = gesture.active && !cancelled && Math.abs(x) >= Math.min(92, card.clientWidth / 4);
      gesture = null;
      card.dataset.dragging = 'false';
      if (card.hasPointerCapture(event.pointerId)) card.releasePointerCapture(event.pointerId);
      if (ready) leave(x < 0 ? 'left' : 'right');
      else returnCard(card);
    };
    card.addEventListener('pointerup', event => end(event, false));
    card.addEventListener('pointercancel', event => end(event, true));
    card.addEventListener('pointerleave', () => {
      if (gesture && !gesture.active) gesture = null;
    });
  }

  async function fillStoryStatistic(stat) {
    let overview;
    try { overview = await getOverview?.(); } catch { /* The reader can continue even when the summary is unavailable. */ }
    if (disposed || !stat.isConnected) return;
    const summary = overview?.wait_summary;
    stat.replaceChildren();
    if (Number.isFinite(summary?.median_days) && summary.documented_count > 0) {
      const value = el('p', 'swipe-story-value');
      value.append(number.format(summary.median_days), el('span', '', ' 天'));
      const scope = Number.isFinite(overview.total_listed)
        ? `全站 ${number.format(overview.total_listed)} 則待領養檔案中` : '全站待領養檔案中';
      const sample = `${scope}，${number.format(summary.documented_count)} 則可由救援或到達時間推算至觀察日`;
      const note = summary.over_1000_count > 0
        ? `${sample}，其中 ${number.format(summary.over_1000_count)} 則達 1,000 天或以上。`
        : `${sample}。`;
      stat.append(value, el('p', 'swipe-story-note', note));
    } else {
      const fallback = Number.isFinite(overview?.total_listed)
        ? `名錄共有 ${number.format(overview.total_listed)} 則待領養檔案，暫無可計算的等待中位數。`
        : '暫時未能顯示等待中位數。';
      stat.append(el('p', 'swipe-story-note', fallback));
    }
    stat.removeAttribute('aria-busy');
  }

  function showStoryCard() {
    if (area.querySelector('.is-story-card')) return;
    storyInterstitialShown = true;
    const card = el('article', 'swipe-card is-story-card');
    card.tabIndex = -1;
    const badge = el('span', 'swipe-story-badge');
    badge.innerHTML = ICONS.paw;
    badge.append('數據背後的故事');
    const heading = el('h2', '', `你已看過 ${number.format(swipedPetsCount)} 則檔案。有起算紀錄的檔案，等待天數中位數是多少？`);
    heading.id = 'swipe-story-heading';
    card.setAttribute('aria-labelledby', heading.id);
    const stat = el('div', 'swipe-story-stat');
    stat.setAttribute('role', 'status');
    stat.setAttribute('aria-busy', 'true');
    stat.append(el('p', 'swipe-story-note', '正在讀取等待數據…'));
    const details = el('a', 'swipe-story-cta', '查看等待數據 ›');
    details.href = '#insights?tab=outliers';
    function dismiss(refocus) {
      showingStoryInterstitial = false;
      render();
      if (refocus && deckIsVisible()) area.querySelector('.swipe-hit')?.focus({ preventScroll: true });
    }
    function leave(direction) {
      if (!showingStoryInterstitial || animating) return;
      animateExit(card, direction, () => dismiss(true));
    }
    details.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      storyReturnHash = location.hash.startsWith('#discover?') ? location.hash : '';
      dismiss(false);
      location.hash = details.hash;
    });
    const skip = button('繼續看下一隻毛孩 →', 'swipe-story-skip', () => leave('left'));
    card.append(badge, heading, stat, details, skip);
    bindDrag(card, leave);
    card.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      leave(event.key === 'ArrowRight' ? 'right' : 'left');
    });
    area.replaceChildren(card);
    if (deckIsVisible()) card.focus({ preventScroll: true });
    fillStoryStatistic(stat);
  }

  function syncGridSaveButton(btn, item) {
    const saved = Boolean(isSaved(item.id));
    btn.setAttribute('aria-pressed', String(saved));
    btn.setAttribute('aria-label', `${saved ? '取消收藏' : '收藏'} ${item.name}`);
  }

  function gridCardFor(item, index) {
    const card = el('article', 'swipe-grid-card');
    card.dataset.listingId = item.id;

    const openBtn = button('', 'swipe-grid-open', () => {
      nextIndex = index;
      openProfile(item.id);
    });
    openBtn.setAttribute('aria-label', `查看 ${item.name} 的完整檔案`);
    openBtn.addEventListener('pointerenter', () => prefetchAnimal?.(item.id), { once: true });

    const photoBox = el('div', 'swipe-grid-photo');
    const fallback = el('span', 'swipe-grid-fallback');
    fallback.innerHTML = ICONS.paw;
    photoBox.append(fallback);

    const photo = previewPhotoUrl(item.photo_url, 'thumb');
    if (photo) {
      const img = el('img');
      img.alt = `${item.name} 的待領養相片`;
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => img.remove(), { once: true });
      img.src = photo;
      photoBox.append(img);
    }

    const body = el('div', 'swipe-grid-body');
    const titleRow = el('div', 'swipe-grid-title');
    titleRow.append(el('h3', '', item.name));
    if (item.sex_key === 'male' || item.sex_key === 'female') {
      const isMale = item.sex_key === 'male';
      const sexBadge = el('span', `sex-badge ${isMale ? 'sex-male' : 'sex-female'}`, isMale ? '♂' : '♀');
      sexBadge.setAttribute('aria-label', isMale ? '雄性' : '雌性');
      titleRow.append(sexBadge);
    }
    body.append(titleRow);

    const metaText = [item.age_label, item.breed].filter(Boolean).join(' · ');
    if (item.species === 'cat' || item.species === 'dog' || metaText) {
      const meta = el('p', 'swipe-grid-meta');
      if (item.species === 'cat' || item.species === 'dog') {
        const spIcon = el('span', `pet-species-icon is-${item.species}`);
        spIcon.innerHTML = ICONS[item.species];
        meta.append(spIcon);
      }
      if (metaText) meta.append(el('span', '', metaText));
      body.append(meta);
    }

    const orgLabel = item.centre_name || item.organisation;
    if (orgLabel) body.append(el('p', 'swipe-grid-org', orgLabel));

    openBtn.append(photoBox, body);

    const saveBtn = button('', 'swipe-grid-save', async event => {
      event.stopPropagation();
      if (saveBtn.disabled) return;
      saveBtn.disabled = true;
      try {
        await toggleSaved(item);
      } finally {
        saveBtn.disabled = false;
        syncGridSaveButton(saveBtn, item);
      }
    });
    saveBtn.innerHTML = ICONS.bookmark;
    syncGridSaveButton(saveBtn, item);

    card.append(openBtn, saveBtn);
    return card;
  }

  function renderSkeleton() {
    const skel = el('div');
    skel.append(createPetLoader(species));
    if (viewMode === 'grid') {
      const grid = el('div', 'swipe-grid');
      for (let i = 0; i < 4; i += 1) grid.append(el('div', 'swipe-skel-grid-item'));
      skel.append(grid);
    } else {
      skel.append(el('div', 'swipe-skel-deck'));
    }
    return skel;
  }

  function renderGrid() {
    actionDock.hidden = true;
    const renderLimit = items.length < total && items.length % 2 === 1 ? items.length - 1 : items.length;
    progress.textContent = renderLimit && total ? `已顯示 ${number.format(renderLimit)} / ${number.format(total)} 則` : '';
    progress.hidden = !progress.textContent;

    if (!items.length) {
      disconnectObserver();
      gridContainer = null;
      gridFooter = null;
      gridRenderedCount = 0;
      return false;
    }

    if (!gridContainer || gridRequestId !== requestId || !area.contains(gridContainer)) {
      gridContainer = el('div', 'swipe-grid');
      gridFooter = el('div', 'swipe-grid-footer');
      gridRenderedCount = 0;
      gridRequestId = requestId;
      area.replaceChildren(gridContainer, gridFooter);
    }

    for (let idx = gridRenderedCount; idx < renderLimit; idx += 1) {
      gridContainer.append(gridCardFor(items[idx], idx));
    }
    gridRenderedCount = renderLimit;

    disconnectObserver();
    gridFooter.replaceChildren();
    if (renderLimit < total) {
      const remaining = total - renderLimit;
      const moreBtn = button(
        busy ? '正在載入更多檔案…' : `載入更多（尚有 ${number.format(remaining)} 則）`,
        'swipe-load-more',
        () => load(),
      );
      moreBtn.disabled = busy;
      gridFooter.append(moreBtn);
      if (!busy && !error && typeof window.IntersectionObserver === 'function') {
        moreObserver = new IntersectionObserver(entries => {
          if (entries.some(entry => entry.isIntersecting)) {
            disconnectObserver();
            load();
          }
        }, { rootMargin: '240px 0px' });
        moreObserver.observe(moreBtn);
      }
    }
    return true;
  }

  function render() {
    originBar.hidden = !originContext || viewMode !== 'deck';
    if (!originBar.hidden) {
      originBack.href = originContext.returnHash;
      const current = items[nextIndex];
      let text = '';
      if (current?.id === originContext.focusedId && !showingStoryInterstitial) {
        const elapsed = elapsedLabel(current);
        text = `正在查看：${current.name}${elapsed ? '（距記錄起點 ' + elapsed + '）' : ''}`;
      } else if (originContext.name) {
        text = '剛才查看：' + originContext.name;
      }
      originText.textContent = text;
      originText.title = text;
    }
    pageIssue.hidden = !((seedRelease || pinnedFocusId && !currentPage) && error && !busy && (viewMode === 'grid' ? items.length : items[nextIndex]));
    if (viewMode !== 'deck') updateCovers();
    if (viewMode === 'grid' && renderGrid()) {
      return;
    }
    disconnectObserver();
    gridContainer = null;
    gridFooter = null;
    gridRenderedCount = 0;

    const item = viewMode === 'deck' ? items[nextIndex] : null;
    if (showingStoryInterstitial && item) {
      originBar.hidden = true;
      actionDock.hidden = true;
      progress.hidden = true;
      showStoryCard();
      return;
    }
    if (!item && !busy && !error) showingStoryInterstitial = false;
    const refocus = document.activeElement?.classList?.contains('swipe-hit') && area.contains(document.activeElement);
    progress.textContent = item && total
      ? `${number.format(nextIndex + 1)} / ${number.format(total)}`
      : '';
    progress.hidden = !progress.textContent;
    actionDock.hidden = !item;
    if (item) {
      skipButton.setAttribute('aria-label', `略過 ${item.name}`);
      saveButton.setAttribute('aria-label', `收藏並看下一則，${item.name}`);
      const { deck } = cardFor(item);
      const arriving = animateFocusArrival && nextIndex === 0 && item.id === pinnedFocusId;
      if (arriving) {
        deck.querySelector('.swipe-card').dataset.arrival = 'focus';
        animateFocusArrival = false;
      }
      area.replaceChildren(deck);
      updateCovers();
      if (refocus || (arriving && deckIsVisible() && !root.contains(document.activeElement))) {
        deck.querySelector('.swipe-hit').focus({ preventScroll: true });
      }
      prefetchAnimal?.(item.id);
      if (items[nextIndex + 1]?.id) prefetchAnimal?.(items[nextIndex + 1].id);
      const pageLead = dwellMs && pageMs ? Math.min(10, 4 + Math.ceil(pageMs / dwellMs)) : 5;
      if (currentPage && !busy && deckIsVisible() && !navigator.connection?.saveData && items.length - nextIndex <= pageLead && items.length < total && backgroundPage !== currentPage + 1) {
        backgroundPage = currentPage + 1;
        load(true);
      }
      return;
    }
    updateCovers();
    if (busy && !error) {
      area.replaceChildren(renderSkeleton());
      return;
    }
    const empty = el('div', 'swipe-empty');
    if (error) {
      empty.append(el('h2', '', '未能載入檔案'), el('p', '', error), button('重試', 'swipe-chip', () => load()));
      if (pinnedFocusId) empty.append(button('瀏覽全部毛孩', 'swipe-chip', () => start()));
    } else if (total) {
      empty.append(el('h2', '', '已瀏覽這批檔案'), button('重新瀏覽', 'swipe-chip', () => {
        swipedPetsCount = 0;
        storyInterstitialShown = false;
        start();
      }));
    } else {
      empty.append(el('h2', '', '找不到符合條件的檔案'), el('p', '', '可調整篩選或搜尋其他名字、機構或地區。'));
      if (query) empty.append(button('清除搜尋', 'swipe-chip', () => {
        search.value = query = '';
        start();
      }));
    }
    area.replaceChildren(empty);
    if (refocus) empty.querySelector('button')?.focus({ preventScroll: true });
  }

  setRoute(initialRoute, true);
  return {
    setRoute,
    setViewMode,
    setActive: updateCovers,
    refreshSaved() {
      updateCovers();
      if (viewMode === 'grid' && gridContainer) {
        for (const card of gridContainer.children) {
          const id = card.dataset?.listingId;
          const btn = card.querySelector?.('.swipe-grid-save');
          const match = items.find(entry => entry.id === id);
          if (btn && match) syncGridSaveButton(btn, match);
        }
        return;
      }
      const card = area.querySelector('.swipe-card');
      if (!animating && !saving && card && items[nextIndex]) syncSavedBadge(items[nextIndex], card);
    },
    destroy() {
      disposed = true;
      releaseInitialCover();
      document.removeEventListener('visibilitychange', updateCovers);
      navigator.connection?.removeEventListener?.('change', updateCovers);
      for (const [url, entry] of covers) forgetCover(url, entry);
      disconnectObserver();
      clearTimeout(timer);
      clearTimeout(searchTimer);
      hideUndoToast();
    },
  };
}
