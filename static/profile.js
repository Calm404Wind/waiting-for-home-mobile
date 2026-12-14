import { el as element, ensureStylesheet, petSymbol, previewPhotoUrl } from './dom.js?v=43.3&rev=2';
import { ICONS } from './icons.js?v=43.3&rev=2';
import { elapsedSummary } from './wait-labels.js?v=43.3&rev=2';
import { dismissSheet, motionEnabled, play, stopMotion } from './motion.js?v=43.3&rev=2';


const SPECIES = { cat: '貓', dog: '狗', unknown: '物種待核對' };
const HISTORY_KEY = 'waitingForHomeAnimal';
const isListingId = value => typeof value === 'string' && /^listing_[\w-]{1,200}$/.test(value);
let activeProfile;
let recentOptions;
let sequence = 0;

window.addEventListener('popstate', event => {
  const entry = event.state?.[HISTORY_KEY];
  if (activeProfile?.entry && !activeProfile.closing && entry?.key === activeProfile.entry.key) return;
  if (isListingId(entry?.listingId) && recentOptions) {
    showAnimal(entry.listingId, recentOptions, entry);
  } else {
    dismissProfile(activeProfile);
  }
});

function button(className, label, handler, text) {
  const control = element('button', className, text);
  control.type = 'button';
  control.setAttribute('aria-label', label);
  control.addEventListener('click', handler);
  return control;
}

function sourceUrl(value, photo = false) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = photo ? new URL(value, location.origin) : new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    if (photo && (url.origin !== location.origin || !url.pathname.startsWith('/media/'))) return null;
    return url.href;
  } catch { return null; }
}

function link(label, raw, className) {
  const value = sourceUrl(raw);
  if (!value) return null;
  const anchor = element('a', className, label);
  anchor.href = value;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  return anchor;
}

function appendSource(root, label, url) {
  const anchor = link(label, url);
  if (anchor) root.append(anchor);
}

function addPreview(host, src) {
  if (!src) return;
  const preview = element('img', 'as-preview');
  preview.alt = '';
  preview.draggable = false;
  preview.src = src;
  host.append(preview);
}

function gallery(item, name, previewSrc) {
  const area = element('section', 'as-gallery');
  area.setAttribute('aria-label', `${name} 的機構照片`);
  const images = [];
  const seen = new Set();
  for (const photo of item.photos || []) {
    const url = sourceUrl(photo.url, true);
    const key = photo.sha256 || url;
    if (!url || seen.has(key)) continue;
    seen.add(key);
    images.push(url);
  }
  const cover = sourceUrl(item.photo_url, true);
  if (!images.length && cover) images.push(cover);
  if (!images.length) {
    const note = element('p', 'as-photo-empty');
    note.append(petSymbol(item.species), '未載入本機相片');
    area.append(note);
    return area;
  }

  const strip = element('div', 'as-photo-strip');
  strip.tabIndex = images.length > 1 ? 0 : -1;
  strip.setAttribute('aria-label', '照片輪播');
  for (const [index, url] of images.entries()) {
    const slide = element('figure', 'as-photo-slide');
    if (!index) addPreview(slide, previewSrc);
    const placeholder = element('span', '', '照片暫不可讀');
    placeholder.hidden = true;
    const picture = element('img', 'as-original');
    picture.alt = `${name} 的機構照片${images.length > 1 ? ` ${index + 1}` : ''}`;
    picture.draggable = false;
    picture.loading = index ? 'lazy' : 'eager';
    const src = previewPhotoUrl(url) || url;
    const retry = button('as-retry as-photo-retry', '重試相片', () => {
      retry.hidden = placeholder.hidden = true;
      picture.hidden = false;
      picture.src = src;
    }, '重試相片');
    retry.hidden = true;
    picture.decoding = 'async';
    picture.addEventListener('error', () => {
      picture.hidden = true;
      retry.hidden = false;
      placeholder.hidden = !!slide.querySelector('.as-preview');
    });
    picture.addEventListener('load', async () => {
      try { await picture.decode?.(); } catch { /* the load event already succeeded */ }
      if (!picture.naturalWidth || !slide.isConnected) return;
      picture.classList.add('is-ready');
      const preview = slide.querySelector('.as-preview');
      if (!preview) return;
      const fade = play(preview, [{opacity:1}, {opacity:0}]);
      const clear = () => preview.remove();
      if (fade) fade.finished.then(clear, clear);
      else clear();
    });
    picture.src = src;
    slide.append(placeholder, picture, retry);
    strip.append(slide);
  }
  area.append(strip);
  if (images.length === 1) return area;
  const footer = element('div', 'as-gallery-footer');
  const indexLabel = element('span');
  indexLabel.setAttribute('aria-live', 'polite');
  let current = 0;
  let frame = 0;
  const previous = button('as-icon as-back', '上一張照片', () => go(current - 1));
  const next = button('as-icon as-forward', '下一張照片', () => go(current + 1));
  footer.append(previous, indexLabel, next);
  area.append(footer);

  function show(index) {
    current = index;
    indexLabel.textContent = `${current + 1} / ${images.length}`;
    previous.disabled = current === 0;
    next.disabled = current === images.length - 1;
  }
  function go(index) {
    if (index < 0 || index >= images.length) return;
    strip.scrollTo({ left:index * strip.clientWidth, behavior:motionEnabled() ? 'smooth' : 'instant' });
    show(index);
  }
  strip.addEventListener('scroll', () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (!strip.clientWidth) return;
      const index = Math.max(0, Math.min(images.length - 1, Math.round(strip.scrollLeft / strip.clientWidth)));
      if (index !== current) show(index);
    });
  }, { passive:true });
  strip.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    go(current + (event.key === 'ArrowLeft' ? -1 : 1));
  });
  show(0);
  return area;
}

function state(label, status) {
  const badge = element('span', 'as-state', label || '狀態待核');
  if (status) badge.dataset.status = status;
  return badge;
}

function timeline(item) {
  const section = element('details', 'as-card as-timeline-details');
  const records = item.history || [];
  section.append(element('summary', 'as-timeline-summary', `官網觀察紀錄（${records.length} 筆）`));
  if (item.adopted_date_label) {
    section.append(element('p', 'as-note', `機構記錄的領養日期 ${item.adopted_date_label}`));
  } else if (item.status === 'adopted') {
    section.append(element('p', 'as-note', '官網已列為已領養。實際領養日期未公佈。'));
  }
  const list = element('ol', 'as-history-list');
  for (const observation of records) {
    const row = element('li', 'as-observation');
    const header = element('div', 'as-observation-heading');
    const observedAt = element('time', '', observation.date_label || observation.date || '觀察日期未標示');
    if (typeof observation.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(observation.date)) observedAt.dateTime = observation.date;
    header.append(observedAt, state(observation.status_label));
    row.append(header);
    const urls = element('div', 'as-links');
    appendSource(urls, '原始紀錄 ↗', observation.source_url);
    if (observation.listing_url !== observation.source_url) appendSource(urls, '官網名錄 ↗', observation.listing_url);
    if (urls.childElementCount) row.append(urls);

    const refs = element('ul');
    for (const [index, photo] of (observation.source_photos ?? observation.photos ?? []).entries()) {
      const entry = element('li');
      appendSource(entry, `照片來源 ${index + 1}`, photo.source_url);
      if (entry.childElementCount) refs.append(entry);
    }
    if (refs.childElementCount || observation.status_raw) {
      const detail = element('details', 'as-photo-list');
      detail.append(element('summary', '', refs.childElementCount ? `查看 ${refs.childElementCount} 筆照片來源` : '查看狀態原文'));
      if (observation.status_raw) detail.append(element('p', 'as-note', observation.status_raw));
      if (refs.childElementCount) detail.append(refs);
      row.append(detail);
    }
    list.append(row);
  }
  section.append(records.length ? list : element('p', 'as-note', '這則檔案暫無可核對的觀察紀錄。'));
  if (item.identity_note) section.append(element('p', 'as-note', item.identity_note));
  return section;
}

function appendFactRow(facts, seenLabels, label, value) {
  if (typeof label !== 'string' || typeof value !== 'string') return;
  const cleanLabel = label.trim();
  const cleanValue = value.trim();
  if (!cleanLabel || !cleanValue) return;
  const normKey = cleanLabel === '所在中心' ? '中心' : cleanLabel;
  if (seenLabels.has(normKey)) return;
  seenLabels.add(normKey);
  const fact = element('div', 'as-fact');
  fact.append(element('dt', '', cleanLabel), element('dd', '', cleanValue));
  facts.append(fact);
}

function view(body, footer, item, onApply, fetchCurrentStory, previewSrc) {
  const name = item.name || '名稱未公佈';
  const summary = element('section', 'as-card');
  const heading = element('h2', 'as-name', name);
  heading.id = 'mobile-animal-name';
  summary.append(state(item.status_label, item.status), heading);
  if (item.in_current_catalogue === false) {
    summary.append(element('p', 'as-wait-note', `此狀態記錄於 ${item.snapshot_date}，最新名錄未收錄這則檔案。`));
  }
  const description = [SPECIES[item.species], item.organisation].filter(Boolean).join(' · ');
  if (description) summary.append(element('p', 'as-subtitle', description));
  const elapsed = elapsedSummary(item);
  if (elapsed) summary.append(element('p', 'as-wait-note', elapsed));

  const facts = element('dl', 'as-facts');
  const seenLabels = new Set();
  const members = item.animal_names?.length > 1 ? item.animal_names.join('、') : null;
  for (const [label, value] of [
    ['年齡', item.age_label],
    ['性別', item.sex],
    ['品種', item.breed],
    ['體型', item.size],
    ['中心', item.centre],
    ['檔案成員', members],
  ]) {
    appendFactRow(facts, seenLabels, label, value);
  }
  summary.append(facts);
  facts.hidden = facts.childElementCount === 0;

  const about = element('section', 'as-card');
  about.append(element('h3', '', '機構介紹'));
  const traitsHost = element('div');
  const storyBody = element('div', 'as-story-body');
  if (item.description) {
    storyBody.append(element('p', 'as-description', item.description));
  }
  const storyStatus = element('p', 'as-story-status', '正在讀取機構介紹…');
  storyStatus.setAttribute('role', 'status');
  const refreshStory = button('as-prepare', '讀取最新官網介紹', async () => {
    refreshStory.disabled = true;
    storyStatus.hidden = false;
    storyStatus.textContent = '正在查閱機構目前公開的介紹…';
    try {
      const latest = await fetchCurrentStory();
      if (about.isConnected) storyView.hydrateStory(latest);
    } catch (cause) {
      if (!about.isConnected) return;
      if (cause?.code === 'test-access') storyView.markStoryFallback(cause);
      else storyStatus.textContent = '暫時未能讀取官網更新。';
    } finally {
      refreshStory.disabled = false;
    }
  }, '讀取最新官網介紹');
  refreshStory.hidden = true;
  about.append(traitsHost, storyBody, storyStatus, refreshStory);

  const originalStory = element('div', 'as-links');
  const sourceFoot = element('div', 'as-source-foot');
  let mainSourceUrl;
  function updateSources(storyUrl) {
    const primary = sourceUrl(storyUrl) || sourceUrl(item.source_url);
    if (primary === mainSourceUrl) return;
    mainSourceUrl = primary;
    originalStory.replaceChildren();
    if (primary) {
      appendSource(originalStory, '查看官網原帖 ↗', primary);
      about.append(originalStory);
    } else originalStory.remove();
    const additional = element('div', 'as-links');
    const centre = sourceUrl(item.centre_evidence_url);
    const contact = sourceUrl(item.contact_url);
    if (centre && centre !== primary) {
      appendSource(additional, centre === contact ? '位置與聯絡 ↗' : '位置來源 ↗', centre);
    }
    if (contact && contact !== primary && contact !== centre) appendSource(additional, '聯絡機構 ↗', contact);
    if (additional.childElementCount) {
      sourceFoot.replaceChildren(element('span', '', '資料出處'), additional);
      body.append(sourceFoot);
    } else sourceFoot.remove();
  }
  const listed = item.in_current_catalogue !== false && ['listed', 'foster_option'].includes(item.status);
  const official = sourceUrl(item.official_action_url) || sourceUrl(item.source_url);
  body.replaceChildren(gallery(item, name, previewSrc), summary, about, timeline(item));
  updateSources(item.source_url);
  if (listed && official) {
    const label = item.status === 'foster_option' ? '向中心查詢領養或暫養' : '向中心查詢';
    const cta = onApply
      ? button('as-cta', label, () => onApply(item, cta), label)
      : link(label, official, 'as-cta');
    footer.replaceChildren(cta);
    footer.hidden = false;
  }

  const storyView = {
    hydrateStory(story) {
      refreshStory.hidden = !story?.can_refresh;
      for (const extra of story?.facts || []) {
        appendFactRow(facts, seenLabels, extra.label, extra.value);
      }
      facts.hidden = facts.childElementCount === 0;

      traitsHost.replaceChildren();
      if (story?.traits?.length) {
        const list = element('ul', 'as-traits');
        list.setAttribute('aria-label', '性格與特徵');
        for (const trait of story.traits) {
          list.append(element('li', '', trait));
        }
        traitsHost.append(list);
      }

      updateSources(story?.source_url);
      const paragraphs = Array.isArray(story?.paragraphs)
        ? story.paragraphs
        : (item.description ? [item.description] : []);
      storyBody.replaceChildren();
      for (const text of paragraphs) storyBody.append(element('p', 'as-description', text));
      let message = '';
      if (story?.live_unavailable) {
        message = paragraphs.length ? '暫時未能取得官網更新，現顯示本期存檔。' : '暫時未能取得官網更新，存檔未附文字介紹。';
      } else if (!paragraphs.length) {
        message = '已收錄的資料未附文字介紹。';
      } else if (story?.source === 'live') {
        message = '已同步官網最新介紹';
      }
      storyStatus.textContent = message;
      storyStatus.hidden = !message;
    },
    markStoryFallback(cause) {
      storyStatus.hidden = false;
      if (cause?.code === 'test-access') {
        const signIn = element('a', '', cause.action);
        signIn.href = cause.href;
        storyStatus.replaceChildren(document.createTextNode(cause.message + ' '), signIn);
      } else {
        storyStatus.textContent = storyBody.childElementCount
          ? '目前顯示已收錄的機構簡介。'
          : '暫無可顯示的機構介紹。';
      }
    },
  };
  return storyView;
}

function buildAnimalUrl(listingId) {
  const url = new URL(location.href);
  url.searchParams.set('animal', listingId);
  if (!url.hash || url.hash.startsWith('#animal=')) {
    url.hash = '#home';
  }
  return url.pathname + url.search + url.hash;
}

function stripAnimalUrl() {
  try {
    const url = new URL(location.href);
    if (!url.searchParams.has('animal')) return;
    url.searchParams.delete('animal');
    const cleanState = history.state ? { ...history.state } : null;
    if (cleanState) delete cleanState[HISTORY_KEY];
    history.replaceState(cleanState, '', url.pathname + url.search + url.hash);
  } catch {
    // Ignore history state restrictions in constrained environments
  }
}

function buildProfileSkeleton(previewSrc) {
  const wrap = element('div', 'as-skeleton');
  wrap.setAttribute('role', 'status');
  wrap.setAttribute('aria-label', '正在載入動物檔案');
  const photo = element('div', 'as-skel-photo');
  addPreview(photo, previewSrc);
  const card1 = element('div', 'as-card');
  card1.append(
    element('div', 'as-skel-line is-kicker'),
    element('div', 'as-skel-line is-title'),
    element('div', 'as-skel-line is-sub'),
  );
  const card2 = element('div', 'as-card');
  card2.append(
    element('div', 'as-skel-line is-kicker'),
    element('div', 'as-skel-line'),
    element('div', 'as-skel-line is-short'),
  );
  wrap.append(photo, card1, card2);
  return wrap;
}

function isInFrame(image) {
  if (!image?.isConnected || !image.naturalWidth) return false;
  const rect = image.getBoundingClientRect();
  const frame = document.getElementById('app-content').getBoundingClientRect();
  const rail = image.closest('.mi-wait-rail')?.getBoundingClientRect() || frame;
  const width = Math.min(frame.right,rail.right,rect.right) - Math.max(frame.left,rail.left,rect.left);
  const height = Math.min(frame.bottom,rect.bottom) - Math.max(frame.top,rect.top);
  return rect.width > 0 && rect.height > 0 && width >= rect.width * .75 && height >= rect.height * .75;
}

function findPhotoOrigin(id) {
  const screen = document.querySelector('.app-screen:not([hidden])');
  for (const card of screen?.querySelectorAll('[data-listing-id]') || []) {
    if (card.dataset.listingId !== id || card.hasAttribute('data-removing')) continue;
    const images = card.querySelectorAll('img:not([hidden])');
    for (const img of images) {
      if (isInFrame(img) && getComputedStyle(img).opacity !== '0') return img;
    }
  }
}

// Keep the image proportional. A changing crop connects square thumbs,
// tilted prints and wide card covers to the same gallery frame.
function movePhoto(profile, reverse = false) {
  const {dialog, origin} = profile;
  const slot = dialog.querySelector('.as-skel-photo, .as-photo-strip');
  if (!motionEnabled() || !slot || !isInFrame(origin) ||
      origin.closest('[data-listing-id]')?.dataset.listingId !== dialog.dataset.listingId ||
      slot.scrollLeft > 1 || dialog.querySelector('.as-scroll').scrollTop > 8) return null;
  const start = origin.getBoundingClientRect();
  const end = slot.getBoundingClientRect();
  const shell = dialog.getBoundingClientRect();
  if (!end.width || !end.height) return null;
  const print = origin.closest('.hero-photo');
  const tilt = print ? getComputedStyle(print).getPropertyValue('--tilt').trim() : '0deg';
  const w = print ? origin.offsetWidth : start.width;
  const h = print ? origin.offsetHeight : start.height;
  const scale = Math.max(w / end.width, h / end.height);
  const cropX = (end.width - w / scale) / 2;
  const cropY = (end.height - h / scale) / 2;
  const x = start.left + start.width / 2 - end.left - end.width / 2;
  const y = start.top + start.height / 2 - end.top - end.height / 2;
  const radius = print ? 6 : Math.min(24, w / 4);
  const photo = element('img','as-flight');
  photo.alt = '';
  photo.src = origin.currentSrc;
  Object.assign(photo.style, {
    left: (end.left - shell.left - dialog.clientLeft) + 'px', top: (end.top - shell.top - dialog.clientTop) + 'px',
    width: end.width + 'px', height: end.height + 'px',
  });
  dialog.append(photo);
  const collapsed = {
    transform: `translate(${x}px,${y}px) rotate(${tilt}) scale(${scale})`,
    clipPath: `inset(${cropY}px ${cropX}px round ${radius / scale}px)`,
  };
  const expanded = {transform:'translate(0px,0px) rotate(0deg) scale(1)',clipPath:'inset(0px 0px round 26px)'};
  const flight = play(photo, reverse ? [expanded, collapsed] : [collapsed, expanded], {
    duration:reverse ? 250 : 325, easing:'cubic-bezier(.26,.72,.2,1)', fill:'both',
  });
  if (!reverse) {
    const remove = () => {
      photo.remove();
      if (profile.flight === flight) profile.flight = null;
    };
    flight.finished.then(remove,remove);
    play(photo, [{opacity:1}, {opacity:0}], {delay:245,duration:80,fill:'both'});
  }
  return flight;
}

function revealProfile(profile) {
  const {dialog} = profile;
  profile.flight = movePhoto(profile);
  if (!profile.flight) {
    play(dialog, [{opacity:0, transform:'translateY(14px)'},{opacity:1,transform:'none'}], {duration:240});
    return;
  }
  play(dialog.querySelector('.as-paper'), [{opacity:0},{opacity:1}], {duration:250});
  play(dialog.querySelector('.as-top'), [{opacity:0},{opacity:1}], {delay:50});
  play(dialog.querySelector('.as-scroll'), [{opacity:0},{opacity:1}], {duration:120,delay:150});
  // A real touch can take over before the photo arrives.
  const interrupt = () => { if (profile.flight && !profile.closing) stopMotion(dialog); };
  dialog.addEventListener('pointerdown', interrupt, {once:true, passive:true});
  dialog.addEventListener('wheel', interrupt, {once:true, passive:true});
}

function dismissProfile(profile) {
  if (!profile?.dialog.open || profile.closing) return;
  const {dialog} = profile;
  profile.closing = true;
  stopMotion(dialog);
  const exit = movePhoto(profile, true);
  if (!exit) return dismissSheet(dialog);
  dialog.dataset.leaving = '';
  dialog.inert = true;
  for (const part of dialog.querySelectorAll('.as-top,.as-scroll,.as-bottom,.as-paper')) {
    play(part, [{opacity:1}, {opacity:0}], {duration:175,fill:'forwards'});
  }
  const finish = () => { if (dialog.open) dialog.close(); };
  exit.finished.then(finish,finish);
}

export function closeAnimal() {
  if (!activeProfile?.dialog.open) return false;
  const profile = activeProfile;
  if (profile.closing) return true;
  if (profile.entry && !profile.entry.initialDeepLink && history.state?.[HISTORY_KEY]?.key === profile.entry.key) {
    if (!profile.returning) {
      profile.returning = true;
      history.back();
    }
  } else {
    stripAnimalUrl();
    dismissProfile(profile);
  }
  return true;
}

export function openAnimal(listingId, options, initialDetail) {
  if (!isListingId(listingId) || !options?.api?.get) return false;
  if (activeProfile?.dialog.open && activeProfile.dialog.dataset.listingId === listingId) return true;
  recentOptions = options;
  const fromDeepLink = Boolean(options.fromDeepLink);
  let entry = { listingId, key: `${Date.now()}-${++sequence}`, initialDeepLink: fromDeepLink };
  try {
    const precedingState = history.state;
    const targetUrl = buildAnimalUrl(listingId);
    if (fromDeepLink) {
      history.replaceState({ ...precedingState, [HISTORY_KEY]: entry }, '', targetUrl);
    } else if (precedingState?.[HISTORY_KEY]) {
      entry.initialDeepLink = Boolean(precedingState[HISTORY_KEY].initialDeepLink);
      history.replaceState({ ...precedingState, [HISTORY_KEY]: entry }, '', targetUrl);
    } else {
      history.pushState({ ...precedingState, [HISTORY_KEY]: entry }, '', targetUrl);
    }
  } catch {
    entry = null;
  }
  showAnimal(listingId, options, entry, initialDetail);
  return true;
}

function showAnimal(listingId, { api, isSaved, toggleSaved, onShare, onApply, onClose }, entry, initialDetail) {
  if (activeProfile?.dialog.open && !activeProfile.closing && activeProfile.dialog.dataset.listingId === listingId && activeProfile.entry?.key === entry?.key) return;
  const previousFocus = document.activeElement;
  const origin = findPhotoOrigin(listingId);
  const previewSrc = origin?.currentSrc;
  activeProfile?.dialog.close();
  ensureStylesheet('/static/profile.css', 'animal-sheet-styles').catch(() => {});
  const dialog = element('dialog', 'animal-sheet');
  dialog.dataset.listingId = listingId;
  dialog.setAttribute('aria-label', '動物檔案');
  const top = element('header', 'as-top');
  const back = button('as-icon as-back', '返回', closeAnimal);
  back.autofocus = true;
  let item;
  const actions = element('div', 'as-top-actions');
  const feedback = element('p', 'as-feedback');
  feedback.setAttribute('role', 'status');
  async function runAction(control, action, message) {
    if (!item || control.disabled) return;
    feedback.textContent = '';
    control.disabled = true;
    try { await action(item); }
    catch { if (dialog.open) feedback.textContent = message; }
    finally {
      if (dialog.open) {
        control.disabled = false;
        updateActions();
      }
    }
  }
  const share = button('as-icon as-share', '分享這則檔案', () => runAction(share, onShare, '暫時無法開啟分享。'), '分享');
  const save = button('as-icon as-save', '收藏這則檔案', () => runAction(save, toggleSaved, '暫時無法更新收藏。'));
  for (const control of [share, save]) control.hidden = true;
  function updateActions() {
    const saved = Boolean(isSaved?.(listingId));
    save.innerHTML = `${ICONS.bookmark}<span>${saved ? '已收藏' : '收藏'}</span>`;
    save.setAttribute('aria-pressed', String(saved));
    save.setAttribute('aria-label', saved ? '取消收藏' : '收藏這則檔案');
  }
  actions.append(share, save);
  top.append(back, element('p', 'as-top-title', '動物檔案'), actions, feedback);
  const body = element('div', 'as-scroll');
  const footer = element('div', 'as-bottom');
  footer.hidden = true;
  const surface = element('div', 'as-paper');
  dialog.append(surface, top, body, footer);
  document.body.append(dialog);
  const profile = { dialog, entry, origin, returning:false, closing:false };
  activeProfile = profile;
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    closeAnimal();
  });
  dialog.addEventListener('close', () => {
    stopMotion(dialog);
    dialog.remove();
    if (activeProfile !== profile) return;
    activeProfile = null;
    if (previousFocus?.isConnected && typeof previousFocus.focus === 'function') previousFocus.focus({ preventScroll:true });
    onClose?.();
  }, { once:true });
  dialog.showModal();

  async function load() {
    body.setAttribute('aria-busy', 'true');
    body.replaceChildren(buildProfileSkeleton(previewSrc));
    let fetched = false;
    try {
      const detail = initialDetail || api.get(`/api/listings/${encodeURIComponent(listingId)}`);
      initialDetail = null;
      item = await detail;
      if (!dialog.open || profile.closing) return;
      fetched = true;
      if (item?.id !== listingId) throw new Error('Unexpected profile response');
      const viewHandle = view(
        body,
        footer,
        item,
        onApply && ((_item, control) => runAction(control, onApply, '暫時無法開啟申請流程。')),
        () => api.get(`/api/listings/${encodeURIComponent(listingId)}/story`, {refresh:true}),
        previewSrc,
      );
      dialog.removeAttribute('aria-label');
      dialog.setAttribute('aria-labelledby', 'mobile-animal-name');
      share.hidden = !onShare;
      save.hidden = !toggleSaved;
      updateActions();
      play(body.querySelector('.as-card'), [{opacity:0,transform:'translateY(10px)'},{opacity:1,transform:'none'}],
        {duration:250, delay:profile.flight ? 125 : 0});
      if (!footer.hidden) play(footer, [{opacity:0,transform:'translateY(15px)'},{opacity:1,transform:'none'}],
        {duration:245, delay:profile.flight ? 175 : 65});

      api.get(`/api/listings/${encodeURIComponent(listingId)}/story`)
        .then(story => {
          if (!dialog.open || dialog.dataset.listingId !== listingId) return;
          viewHandle.hydrateStory(story);
        })
        .catch(cause => {
          if (!dialog.open || dialog.dataset.listingId !== listingId) return;
          viewHandle.markStoryFallback(cause);
        });
    } catch (cause) {
      if (!dialog.open || profile.closing) return;
      const error = element('div', 'as-card as-loading');
      error.setAttribute('role', 'alert');
      footer.hidden = true;
      for (const control of [share, save]) control.hidden = true;
      if (cause.code === 'test-access') {
        const verify = element('a', 'as-retry', cause.action + '並返回檔案');
        verify.href = cause.href;
        error.append(element('p', '', cause.message), verify);
      } else if (cause.status === 404) {
        error.append(element('p', '', '目前的領養名錄找不到這則動物檔案。'),
          button('as-retry', '返回', closeAnimal, '返回'));
      } else {
        let message = '未能連接動物檔案，請檢查網絡後重試。';
        if (fetched || cause.status === 200) message = '已收到檔案回應，但未能顯示內容。請重新載入。';
        else if (cause.status) message = '動物檔案服務暫時無法提供資料，請稍後重試。';
        error.append(element('p', '', message), button('as-retry', '重新載入', load, '重新載入'));
      }
      body.replaceChildren(error);
    } finally { body.setAttribute('aria-busy', 'false'); }
  }
  void load();
  revealProfile(profile);
}
