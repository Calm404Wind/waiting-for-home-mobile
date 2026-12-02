export const ASSET_VERSION = '32';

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
      link.href = path.includes('?') ? path : `${path}?v=${ASSET_VERSION}`;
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
