import { ICONS } from './icons.js?v=43.0&rev=1';

export const ASSET_VERSION = '43.0';
// Keep the immutable asset query in sync with the service worker shell.
export const ASSET_QUERY = `v=${ASSET_VERSION}&rev=1`;

export const SWIPE_PAGE_SIZE = 14;
export const SWIPE_VIEW_MODE_KEY = 'waitingForHomeDiscoverView';

export function embeddedCover(item) {
  const value = item?.preview_data_url;
  return typeof value === 'string' && value.length <= 2100 && /^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : null;
}

const stylesheetPromises = new Map();

export function previewPhotoUrl(path, view = 'card') {
  if (typeof path !== 'string' || !path) return null;
  try {
    const url = new URL(path, location.origin);
    if (url.origin !== location.origin || !/^\/media\/[\w-]+$/.test(url.pathname)) return null;
    url.searchParams.set('view', view);
    return url.pathname + url.search;
  } catch {
    return null;
  }
}

export function el(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

// A missing local image says nothing about what the shelter has published.
export function petSymbol(species) {
  const kind = species === 'cat' || species === 'dog' ? species : 'paw';
  const symbol = el('span', 'wfh-pet-symbol is-' + kind);
  symbol.innerHTML = ICONS[kind];
  return symbol;
}

const loaderAnimals = {
  cat: `<svg class="wfh-loader-animal" viewBox="0 0 60 40" fill="currentColor" aria-hidden="true" focusable="false">
    <path d="M17 23C11 24 9 20 9 15C9 10 7 7 4 9" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"/>
    <path d="M12 24C13 17 18 10 26 10C32 9 36 12 39 16L40 8L45 12L49 12L53 7L53 15L56 17L53 20C51 22 48 23 45 23L41 26L49 28Q51 29 50 31Q49 32 47 32L36 29Q34 28 35 24C31 23 28 23 25 26L21 33L15 34Q13 34 13 32L17 30L18 26L13 29L7 28Q5 27 6 25L11 26Z"/>
    <circle cx="50" cy="16" r="1" fill="var(--app-paper-soft)"/>
  </svg>`,
  dog: `<svg class="wfh-loader-animal" viewBox="0 0 60 40" fill="currentColor" aria-hidden="true" focusable="false">
    <path class="wfh-loader-tail" d="M18 21C12 23 7 21 4 16C3 14 5 13 7 15C10 18 13 18 18 17Z"/>
    <path d="M13 23C13 18 17 15 22 15L33 16L38 13C39 9 42 7 46 8C50 8 51 11 52 13L57 14L56 18C55 21 50 21 47 21L41 25L48 30L53 30Q55 31 53 33L47 33L36 27L32 30L27 28L23 25L18 30L11 33L7 32Q6 30 9 29L14 27L16 23L11 25L7 25Q5 24 6 22L11 22Z"/>
    <path d="M40 11C37 12 35 15 34 18Q32 23 37 23C41 23 42 17 43 13" fill="currentColor" stroke="var(--app-paper-soft)" stroke-width="1.2" stroke-linecap="round"/>
    <circle cx="48" cy="12.5" r="1" fill="var(--app-paper-soft)"/>
  </svg>`,
};

export function createPetLoader(species = '', label = '正在載入…') {
  const pet = species === 'cat' || species === 'dog' ? species : 'all';
  const loader = el('div', 'wfh-pet-loader');
  loader.dataset.species = pet;
  loader.setAttribute('role', 'status');
  loader.setAttribute('aria-live', 'polite');

  const art = el('span', 'wfh-pet-loader-art');
  art.setAttribute('aria-hidden', 'true');
  for (let step = 0; step < (pet === 'all' ? 3 : 2); step++) {
    const paw = el('span', 'wfh-loader-paw');
    paw.innerHTML = ICONS.paw;
    art.append(paw);
  }
  if (pet !== 'all') {
    art.insertAdjacentHTML('beforeend', loaderAnimals[pet]);
    if (arguments[1] === undefined) label = pet === 'cat' ? '貓咪檔案準備中…' : '狗狗檔案準備中…';
  }
  loader.append(art, el('span', 'wfh-pet-loader-label', label));
  return loader;
}

export function makeButton(className = '', text = '', onClick, ariaLabel) {
  const control = el('button', className, text);
  control.type = 'button';
  if (ariaLabel) control.setAttribute('aria-label', ariaLabel);
  if (onClick) control.addEventListener('click', onClick);
  return control;
}

export function iconPill(svgHtml, text, className, onClick) {
  const control = makeButton(className, '', onClick);
  const wrap = el('span');
  wrap.innerHTML = svgHtml;
  const svg = wrap.firstElementChild;
  if (svg) control.append(svg);
  if (text) control.append(el('span', '', text));
  return control;
}

export function ensureStylesheet(path, customId) {
  const linkId = customId || 'wfh-css-' + path.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
  if (document.getElementById(linkId)?.dataset.loaded === 'true') {
    return Promise.resolve();
  }
  let pending = stylesheetPromises.get(linkId);
  if (!pending) {
    pending = new Promise((resolve, reject) => {
      const existing = document.getElementById(linkId);
      if (existing) existing.remove();
      const link = document.createElement('link');
      link.id = linkId;
      link.rel = 'stylesheet';
      link.href = path.includes('?') ? path : `${path}?${ASSET_QUERY}`;
      link.onload = () => {
        link.dataset.loaded = 'true';
        resolve();
      };
      link.onerror = () => {
        link.remove();
        stylesheetPromises.delete(linkId);
        reject(new Error(`Stylesheet unavailable: ${path}`));
      };
      document.head.append(link);
    });
    stylesheetPromises.set(linkId, pending);
  }
  return pending;
}
