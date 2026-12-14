import { ASSET_QUERY, createPetLoader, el as node, ensureStylesheet, iconPill, makeButton, petListMeta, petSymbol, previewPhotoUrl } from './dom.js?v=43.3&rev=2';
import { ICONS } from './icons.js?v=43.3&rev=2';
import { elapsedLabel, elapsedSummary } from './wait-labels.js?v=43.3&rev=2';
import { flowPathCounts, flowSnapshotDates } from './flow-paths.js?v=43.3&rev=2';
import { REGIONS, regionOf } from './map-regions.js?v=43.3&rev=2';
import { bindScatterViewport, MIN_SCATTER_SCALE, MAX_SCATTER_SCALE } from './scatter-viewport.js?v=43.3&rev=2';

const SVG = 'http://www.w3.org/2000/svg';
const numberFormat = new Intl.NumberFormat('zh-HK');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

// One introduction per chart per visit. Gestures and keyboard navigation
// expose the final, interactive chart immediately, even during a reveal.
function revealChart(panel, target, seen, tab) {
  if (!target || seen.has(tab) || reducedMotion.matches) return;
  const events = new AbortController();
  let observer;
  function stop() {
    observer?.disconnect();
    events.abort();
    panel.classList.remove('mi-intro');
  }
  function play() {
    observer?.disconnect();
    seen.add(tab);
    panel.classList.add('mi-intro');
    for (const type of ['pointerdown', 'focusin', 'wheel']) {
      panel.addEventListener(type, stop, {capture:true, passive:true, signal:events.signal});
    }
    panel.addEventListener('animationend', event => {
      if (event.target.matches('.mi-wait-showcase, .mi-age:last-child i, .mi-trend-marker, .mi-flow-node[data-stage="2"]')) stop();
    }, {signal:events.signal});
    panel.addEventListener('animationcancel', stop, {signal:events.signal});
    reducedMotion.addEventListener('change', stop, {signal:events.signal});
  }
  const bounds = target.getBoundingClientRect();
  if ((bounds.height && bounds.top < innerHeight && bounds.bottom > 0) || !('IntersectionObserver' in window)) {
    play();
  } else {
    observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting) && !events.signal.aborted) play();
    }, {rootMargin:'40px'});
    observer.observe(target);
  }
  return stop;
}

function drawing(tag, attributes, text) {
  const element = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(className, label, action) {
  return makeButton(className, label, action);
}

function select(className, label, choices, value, change) {
  const element = node('select', className);
  element.setAttribute('aria-label', label);
  for (const [id, text] of choices) {
    const option = node('option', '', text);
    option.value = id;
    element.append(option);
  }
  element.value = value;
  element.addEventListener('change', () => change(element.value));
  return element;
}

function source(label, value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol)) return null;
    const link = node('a', '', label);
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  } catch {
    return null;
  }
}

function finite(value) { return typeof value === 'number' && Number.isFinite(value); }
function format(value) { return finite(value) ? numberFormat.format(value) : '—'; }

function withChartFullscreen(block) {
  const heading = block.querySelector('h3');
  const header = node('header', 'mi-chart-head');
  const content = node('div', 'mi-chart-body');
  const dialog = node('dialog', 'mi-fullscreen-dialog mi-chart-dialog');
  const title = heading.textContent;
  dialog.setAttribute('aria-label', title);
  const toolbar = node('header', 'mi-chart-head');
  const close = button('mi-chart-action', '✕ 關閉', () => dialog.close());
  toolbar.append(node('h3', '', title), close);
  dialog.append(toolbar);

  const expand = button('mi-chart-action', '⤢ 放大', () => {
    dialog.append(content);
    dialog.showModal();
    close.focus({preventScroll: true});
  });
  expand.setAttribute('aria-haspopup', 'dialog');
  expand.setAttribute('aria-label', '放大圖表：' + title);
  header.append(heading, expand);
  content.append(...block.childNodes);
  block.append(header, content, dialog);
  dialog.addEventListener('close', () => {
    block.insertBefore(content, dialog);
    if (expand.isConnected && !expand.closest('[hidden]') && !document.querySelector('dialog[open]')) {
      expand.focus({preventScroll: true});
    }
  });
  return block;
}

function panel(title, detail) {
  const block = node('section', 'mi-panel');
  block.append(node('h3', '', title));
  if (detail) block.append(node('p', '', detail));
  return block;
}

function centreMap(data, selectedCentre, onCentre, api, species, viewListings) {
  const block = node('section', 'mi-panel');
  const centres = data.centres || [];
  const located = centres.filter(item => finite(item.longitude) && finite(item.latitude));
  const byCoordinate = new Map();
  for (const centre of located) {
    const key = `${centre.longitude},${centre.latitude}`;
    if (!byCoordinate.has(key)) byCoordinate.set(key, []);
    byCoordinate.get(key).push(centre);
  }
  const points = [...byCoordinate].map(([key, entries]) => ({
    id: entries.length === 1 ? entries[0].id : `location:${key}`,
    name: entries.length === 1 ? entries[0].name : `${entries[0].organisation}（同址 ${entries.length} 中心）`,
    shortName: entries.length === 1 ? (entries[0].short_name || entries[0].name) : `${entries[0].organisation} · ${entries.length}處`,
    district: entries[0].district || '',
    entries,
    count: entries.reduce((total, entry) => total + entry.count, 0),
  }));
  const shared = new Map(points.filter(point => point.entries.length > 1).map(point => [point.id, point]));
  const regionCentres = scope => scope === '全港' ? centres : centres.filter(c => regionOf(c.district) === scope);
  const largest = entries => entries.reduce((best, c) => !best || c.count > best.count ? c : best, null);
  let selected = selectedCentre, region = '全港', camera = selectedCentre ? 'centre' : 'region';
  let map = null, geometry = null, geometryFailed = false, geometryRequest = null, mode = 'loading', destroyed = false;

  const head = node('div', 'mi-map-head');
  const resetMapBtn = button('mi-map-reset', '‹ 全港概覽', () => changeSelection('', '全港'));
  resetMapBtn.setAttribute('aria-label', '清除中心篩選並返回全港視角');
  head.append(node('h3', '', '領養中心分布'), resetMapBtn);
  const plotted = data.map_coverage?.plotted_listings ?? points.reduce((sum, point) => sum + point.count, 0);
  const unplotted = data.total - plotted;
  const coverage = node('p', 'mi-map-coverage');
  coverage.textContent = data.total
    ? `待領養名錄共 ${format(data.total)} 則檔案，${format(plotted)} 則可定位（${format(Math.round(1000 * plotted / data.total) / 10)}%），${format(unplotted)} 則未能定位。`
    : '目前篩選範圍內沒有待領養檔案。';
  const regions = node('div', 'mi-regions');
  regions.setAttribute('role', 'group');
  regions.setAttribute('aria-label', '按大區查看領養中心');
  const regionButtons = new Map();
  for (const scope of REGIONS) {
    const entries = regionCentres(scope);
    const chip = button('mi-region', '', () => {
      if (scope === '全港') return changeSelection('', scope);
      const regionalExample = largest(entries.filter(c => finite(c.longitude) && finite(c.latitude))) || largest(entries);
      changeSelection(regionalExample?.id || '', scope);
    });
    chip.dataset.region = scope;
    chip.append(node('span', '', scope), node('span', 'mi-region-count', format(entries.length)));
    chip.setAttribute('aria-label', `${scope}，${format(entries.length)} 個中心`);
    chip.disabled = scope !== '全港' && !entries.length;
    regions.append(chip);
    regionButtons.set(scope, chip);
  }
  const stage = node('div', 'mi-map-stage');
  const loading = node('div', 'mi-map-canvas mi-map-loading', '正在載入領養中心地圖…');
  loading.setAttribute('role', 'status');
  stage.append(loading);
  block.append(head, coverage, regions, stage);
  const choices = select('mi-select mi-centre-choice', '選擇公開領養中心', [], '', chooseCentre);
  if (centres.length) block.append(choices);
  const boundarySource = source('行政區邊界來源 ↗', data.districts_source_url);
  if (boundarySource) boundarySource.className = 'mi-boundary-source';
  const notice = node('div', 'mi-map-hint');
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  const card = node('div', 'mi-centre-card');
  card.hidden = true;
  card.setAttribute('aria-live', 'polite');
  block.append(notice, card);
  if (boundarySource) block.append(boundarySource);

  function updateChoices() {
    choices.replaceChildren(new Option('選擇領養中心', ''));
    for (const [id, point] of shared) {
      if (region === '全港' || regionOf(point.district) === region) choices.add(new Option(point.name, id));
    }
    for (const centre of regionCentres(region)) {
      choices.add(new Option(`${centre.name}（${format(centre.count)} 則）`, centre.id));
    }
    for (const [name, chip] of regionButtons) chip.setAttribute('aria-pressed', String(name === region));
  }

  function syncView(animate = false) {
    if (!map) return;
    map.setRegion(region);
    map.updateSelection(selected);
    if (camera === 'centre') map.focus(selected, animate);
    else map.fit(region, animate);
  }

  function changeSelection(id, scope = region, zoomToCentre = false) {
    if (scope !== region) {
      region = scope;
      updateChoices();
    }
    const changed = selected !== id;
    selected = id;
    camera = id && zoomToCentre ? 'centre' : 'region';
    choices.value = selected;
    resetMapBtn.hidden = !selected && region === '全港';
    showCentre(selected);
    syncView(true);
    onCentre(selected, changed);
    if (zoomToCentre && !card.hidden) {
      // Keep the selected marker in view on compact phones. Revealing the
      // whole address and all links would push the map above the viewport.
      const action = card.querySelector('.mi-primary-cta, .mi-centre-sublist') || card;
      action.scrollIntoView({block:'nearest', behavior:reducedMotion.matches ? 'instant' : 'smooth'});
    }
  }

  function chooseCentre(id) {
    const district = shared.get(id)?.district || centres.find(centre => centre.id === id)?.district;
    const scope = region === '全港' || !district ? region : regionOf(district) || '全港';
    changeSelection(id, scope, Boolean(id));
  }

  function makePin(point) {
    const pin = button(`mi-pin${point.count ? '' : ' is-empty'}`, '');
    pin.setAttribute('aria-label', `${point.name}，${point.count ? format(point.count) + ' 則待領養檔案' : '暫無對應檔案'}`);
    pin.dataset.point = point.id;
    const tag = node('span', 'mi-pin-tag', point.shortName);
    tag.setAttribute('aria-hidden', 'true');
    pin.append(tag, node('span', 'mi-pin-core', point.count ? format(point.count) : ''));
    return pin;
  }

  function updateNotice() {
    notice.replaceChildren();
    if (mode === 'atlas') {
      notice.append(node('span', '', '底圖暫時無法載入，現顯示行政區示意圖。'), button('mi-map-retry', '重試底圖', useStreetMap));
    }
    if (mode === 'unavailable') {
      notice.append(node('span', '', '地圖暫時無法載入，仍可從選單查看中心。'), button('mi-map-retry', '重試地圖', useStreetMap));
    }
    if (geometryFailed) {
      notice.append(node('span', '', '行政區邊界暫時無法載入。'), button('mi-map-retry', '重試邊界', loadDistricts));
    }
    notice.hidden = !notice.childElementCount;
    if (boundarySource) boundarySource.hidden = !geometry;
  }

  function loadDistricts() {
    if (geometryRequest || geometry) return;
    geometryFailed = false;
    updateNotice();
    geometryRequest = api.get('/api/map-districts').then(result => {
      if (destroyed) return;
      if (!result?.features?.length) throw Error('Missing district boundaries');
      geometry = result;
      map?.setDistricts(geometry);
    }).catch(() => { geometryFailed = true; }).finally(() => {
      geometryRequest = null;
      if (!destroyed) updateNotice();
    });
  }

  async function useAtlas() {
    if (destroyed || mode === 'atlas-loading' || mode === 'atlas') return;
    mode = 'atlas-loading';
    map?.destroy();
    map = null;
    stage.replaceChildren(loading);
    try {
      const {createDistrictAtlas} = await import(`./district-atlas.js?${ASSET_QUERY}`);
      if (destroyed) return;
      map = createDistrictAtlas(stage, points, chooseCentre);
      mode = 'atlas';
      if (geometry) map.setDistricts(geometry);
      syncView();
    } catch {
      if (destroyed) return;
      mode = 'unavailable';
      stage.replaceChildren();
    }
    updateNotice();
  }
  async function useStreetMap() {
    if (destroyed || mode === 'street' || mode === 'connecting') return;
    mode = 'connecting';
    updateNotice();
    try {
      const [{createStreetMap}] = await Promise.all([
        import(`./street-map.js?${ASSET_QUERY}`),
        ensureStylesheet('/static/vendor/leaflet/leaflet.css', 'waiting-for-home-leaflet-css'),
      ]);
      if (destroyed) return;
      map?.destroy();
      map = null;
      const canvas = node('div', 'mi-map-canvas mi-street-canvas');
      canvas.setAttribute('role', 'region');
      canvas.setAttribute('aria-label', '香港領養中心互動地圖');
      stage.replaceChildren(canvas);
      mode = 'street';
      map = createStreetMap(canvas, points, selected, makePin, useAtlas, chooseCentre);
      if (geometry) map.setDistricts(geometry);
      syncView();
    } catch {
      useAtlas();
    }
  }
  function showCentre(id) {
    const centre = centres.find(item => item.id === id);
    const group = shared.get(id);
    if (card.dataset.centre === id) return;
    card.dataset.centre = id;
    card.replaceChildren();
    if ((group || centre) && card.isConnected && !reducedMotion.matches) {
      card.getAnimations?.().forEach(animation => animation.cancel());
      card.animate?.([{opacity:.4, transform:'translateY(10px)'}, {opacity:1, transform:'none'}],
        {duration:240, easing:'cubic-bezier(.16,1,.3,1)'});
    }
    if (group) {
      card.hidden = false;
      const top = node('div', 'mi-centre-card-top');
      top.append(node('h4', '', group.shortName || group.name), button('mi-centre-clear', '收起', () => changeSelection('')));
      card.append(top);
      const first = group.entries[0];
      const metaParts = [first?.district, first?.address].filter(Boolean).join(' · ');
      if (metaParts) card.append(node('p', '', metaParts));
      const sublist = node('div', 'mi-centre-sublist');
      for (const entry of group.entries) {
        sublist.append(button('mi-centre-subbtn', `${entry.short_name || entry.name}（${format(entry.count)} 則）`, () => chooseCentre(entry.id)));
      }
      card.append(sublist);
      return;
    }
    if (!centre) {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    const photoSource = source('中心照片', centre.photo_url);
    if (photoSource) {
      const photo = node('img');
      photo.src = photoSource.href;
      photo.alt = centre.name;
      photo.loading = 'lazy';
      photo.addEventListener('error', () => photo.remove(), { once: true });
      card.append(photo);
    }
    const top = node('div', 'mi-centre-card-top');
    top.append(node('h4', '', centre.short_name || centre.name), button('mi-centre-clear', '收起', () => changeSelection('')));
    card.append(top);
    const metaParts = [centre.district, centre.address].filter(Boolean).join(' · ');
    if (metaParts) card.append(node('p', '', metaParts));
    card.append(node('p', '', centre.count
      ? `${format(centre.count)} 則待領養`
      : '本站尚無可對應此中心的檔案，可向機構查詢。'));
    const reference = source('機構官網 ↗', centre.source_url);
    const gmapsUrl = finite(centre.latitude) && finite(centre.longitude)
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${centre.latitude},${centre.longitude}`)}`
      : centre.coordinate_source_url;
    const coordinate = source('Google Maps ↗', gmapsUrl);
    const links = node('div', 'mi-link-row');
    if (centre.count > 0) {
      card.append(button('mi-primary-cta', '查看中心檔案', viewListings));
      const query = new URLSearchParams({ centre_id: centre.id });
      if (species) query.set('species', species);
      const listings = node('a', '', `在探索查看全部 ${format(centre.count)} 則檔案`);
      listings.href = '#discover?' + query;
      links.append(listings);
    } else if (reference) {
      const primaryRef = source('前往機構官網查詢 ↗', centre.source_url);
      if (primaryRef) {
        primaryRef.className = 'mi-primary-cta';
        card.append(primaryRef);
      }
    }
    if (centre.count > 0 && reference) links.append(reference);
    if (coordinate && coordinate.href !== reference?.href) links.append(coordinate);
    if (finite(centre.latitude) && finite(centre.longitude)) {
      const viewpoint = encodeURIComponent(`${centre.latitude},${centre.longitude}`);
      links.append(source('附近街景 ↗', `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${viewpoint}`));
    }
    if (links.childElementCount) card.append(links);
  }

  updateChoices();
  choices.value = selected;
  resetMapBtn.hidden = !selected;
  showCentre(selected);
  loadDistricts();
  useStreetMap();
  return {
    block, shared,
    resize() { map?.resize(); },
    destroy() { destroyed = true; map?.destroy(); },
  };
}

function takeawayBanner(kicker, lead, sub = '', icon = '') {
  const box = node('div', 'mi-takeaway');
  if (kicker) {
    const label = node('span', 'mi-takeaway-kicker', kicker);
    if (icon) label.insertAdjacentHTML('afterbegin', icon);
    box.append(label);
  }
  box.append(node('p', 'mi-takeaway-lead', lead));
  if (sub) box.append(node('p', 'mi-takeaway-sub', sub));
  return box;
}

function ageChart(data, selectedAge, onAge, previousBars) {
  const block = panel('牠們的餘生，還在等你填滿...');
  const rows = node('div','mi-age-list');
  const ages = data.ages || [];
  const known = ages.filter(item => ['young','adult','senior'].includes(item.key) && finite(item.count) && item.count > 0);
  const unknown = ages.find(item => item.key === 'unknown')?.count || 0;
  const grouped = ages.find(item => item.key === 'group')?.count || 0;
  const totalCount = data.total ?? ages.reduce((sum, item) => sum + (item.count || 0), 0);
  if (known.length) {
    const topAge = known.reduce((best, item) => item.count > best.count ? item : best, known[0]);
    const pct = totalCount ? Math.round((topAge.count / totalCount) * 100) : 0;
    const lead = `在單一年齡組別中，以「${topAge.label}」最多（${format(topAge.count)} 則，佔全部待領養檔案 ${pct}%）`;
    const sub = grouped ? `${format(grouped)} 則為成對或多隻檔案` : '';
    block.append(takeawayBanner('你知道嗎？', lead, sub));
  }
  const maximum = Math.max(1,...ages.map(item => item.count || 0));
  const keys = new Map();
  for (const [index, age] of ages.entries()) {
    const bar = button('mi-age','',() => onAge(age.key));
    bar.dataset.ageKey = age.key;
    bar.disabled = !age.count;
    bar.setAttribute('aria-pressed',String(age.key === selectedAge));
    const percent = totalCount ? Math.round(age.count * 100 / totalCount) : 0;
    const countLabel = `${format(age.count)} 則（${percent}%）`;
    bar.setAttribute('aria-label', `${age.label}，${countLabel}`);
    const row = node('span','mi-age-row');
    row.append(node('span','',age.label),node('strong','',countLabel));
    const track = node('span','mi-age-track');
    track.setAttribute('aria-hidden','true');
    const fill = node('i');
    fill.style.setProperty('--mi-bar',`${Math.max(0, age.count || 0) * 100 / maximum}%`);
    fill.style.setProperty('--mi-lag', `${index * 40}ms`);
    if (previousBars) {
      fill.style.setProperty('--mi-from', previousBars.get(age.key) || '0%');
      fill.classList.add('mi-age-change');
    }
    if (age.count > 0) {
      const paw = node('span', 'mi-age-paw');
      paw.setAttribute('aria-hidden', 'true');
      paw.innerHTML = ICONS.paw;
      fill.append(paw);
    }
    track.append(fill);
    bar.append(row,track);
    rows.append(bar);
    keys.set(age.key,bar);
  }
  if (!ages.length) rows.append(node('p','mi-note','這個篩選範圍暫無年齡資料。'));
  block.append(rows, node('p', 'mi-ps-note', `共 ${format(totalCount)} 則待領養檔案，${format(unknown)} 則年齡未明或跨組。`));
  return {block, update(id) {
    for (const [key,bar] of keys) bar.setAttribute('aria-pressed',String(key === id));
  }};
}

function supportedDuration(value) {
  return finite(value) && value >= 0;
}

function imageAsset(value, alt) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value, window.location.href);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    const image = node('img');
    image.src = previewPhotoUrl(value, 'thumb') || url.href;
    image.alt = alt;
    image.loading = 'lazy';
    image.addEventListener('error', () => image.remove(), {once:true});
    return image;
  } catch {
    return null;
  }
}

const AGE_BAND_COLUMNS = [
  { key: 'young', label: '幼年', sub: '<1歲' },
  { key: 'adult', label: '成年', sub: '1至未滿7歲' },
  { key: 'senior', label: '老年', sub: '≥7歲' },
];

function deterministicJitter(id) {
  let hash = 2166136261;
  const text = String(id || '');
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 1000) / 1000 - 0.5;
}

// A point owns the part of its touch target closer to it than to any neighbour.
// Coordinates are local to the point so the path works at every SVG scale.
function scatterHitRegion(point, points) {
  const reach = 24;
  let polygon = [[-reach, -reach], [reach, -reach], [reach, reach], [-reach, reach]];
  for (const other of points) {
    if (other === point) continue;
    const dx = other.x - point.x, dy = other.y - point.y;
    const halfDistanceSquared = (dx * dx + dy * dy) / 2;
    if (halfDistanceSquared >= reach * (Math.abs(dx) + Math.abs(dy))) continue;
    const clipped = [];
    for (let i = 0; i < polygon.length; i++) {
      const [ax, ay] = polygon[i];
      const [bx, by] = polygon[(i + 1) % polygon.length];
      const a = ax * dx + ay * dy - halfDistanceSquared;
      const b = bx * dx + by * dy - halfDistanceSquared;
      if (a <= 0) clipped.push([ax, ay]);
      if ((a < 0 && b > 0) || (a > 0 && b < 0)) {
        const t = a / (a - b);
        clipped.push([ax + t * (bx - ax), ay + t * (by - ay)]);
      }
    }
    polygon = clipped;
  }
  return 'M' + polygon.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join('L') + 'Z';
}

function openStorySheet(item, openProfile, api, historical = false) {
  const sheet = node('dialog', 'mi-story-sheet');
  const title = historical ? '歷史檔案' : '查看牠的故事';
  sheet.setAttribute('aria-label', `${title}：${item.name || '動物'}`);
  const handle = node('div', 'mi-story-handle');
  handle.setAttribute('aria-hidden', 'true');
  const header = node('header');
  function closeSheet() {
    if (!sheet.open || sheet.dataset.closing) return;
    if (reducedMotion.matches || !sheet.animate) return sheet.close();
    sheet.dataset.closing = 'true';
    const exit = sheet.animate([{opacity:0, transform:'translateY(22px)'}],
      {duration:170, easing:'ease-in', fill:'forwards'});
    exit.onfinish = exit.oncancel = () => sheet.close();
  }
  const closeBtn = button('mi-story-close', '關閉', closeSheet);
  closeBtn.setAttribute('aria-label', '關閉故事面板');
  header.append(node('h3', '', title), closeBtn);

  const card = node('article', 'mi-story-card');
  card.dataset.listingId = item.id;
  const name = item.name || '動物個案';
  const image = imageAsset(item.photo_url, name);
  if (image) card.append(image);

  const head = node('div', 'mi-story-head');
  head.append(node('h4', '', name));
  if (historical) head.append(node('strong', 'mi-story-meta', `${item.snapshot_date} 觀察 · ${item.status_label}`));
  const speciesWord = item.species === 'cat' ? '貓' : item.species === 'dog' ? '狗' : '物種待核對';
  const metaText = [speciesWord, item.age_label, item.breed, item.organisation].filter(Boolean).join(' · ');
  if (metaText) head.append(node('p', 'mi-story-meta', metaText));
  card.append(head);

  const elapsed = elapsedSummary(item);
  if (elapsed) card.append(node('p', 'mi-story-wait', elapsed));
  if (item.intake_evidence) {
    const evidence = node('details', 'mi-table');
    evidence.append(node('summary', '', '查看起算時間的機構原文'), node('p', '', item.intake_evidence));
    card.append(evidence);
  }

  const storyBox = node('div', 'mi-story-text');
  if (item.description) {
    storyBox.append(node('p', '', item.description));
  }
  const loadingNote = node('small', '', api ? '正在讀取機構介紹…' : '');
  if (!loadingNote.textContent) loadingNote.hidden = true;
  storyBox.append(loadingNote);
  card.append(storyBox);

  const reference = node('div', 'mi-link-row');
  const original = source('查看機構原始檔案 ↗', item.source_url);
  if (original) reference.append(original);
  card.append(reference);
  const events = (item.observations || []).filter(event => event.date && event.status_label);
  if (events.length) {
    const list = node('ol', 'mi-story-events');
    for (const event of events) {
      const row = node('li');
      const date = node('time', '', event.date);
      date.dateTime = event.date;
      row.append(date, node('span', '', event.status_label));
      list.append(row);
    }
    card.append(list);
  }

  if (item.id) {
    card.append(button('mi-story-action', historical ? '查看最新檔案及觀察紀錄' : '查看完整檔案', () => {
      sheet.close();
      openProfile(item.id);
    }));
  }

  sheet.append(handle, header, card);
  sheet.addEventListener('click', event => {
    if (event.target === sheet) closeSheet();
  });
  sheet.addEventListener('cancel', event => { event.preventDefault(); closeSheet(); });
  sheet.addEventListener('close', () => sheet.remove(), { once: true });
  document.body.append(sheet);
  sheet.showModal();

  if (api && item.id) {
    api.get(`/api/listings/${encodeURIComponent(item.id)}/story`)
      .then(story => {
        if (!sheet.open) return;
        const storySource = story?.source_url !== item.source_url ? source('查看機構原始檔案 ↗', story?.source_url) : null;
        if (storySource) reference.replaceChildren(storySource);
        const paragraphs = Array.isArray(story?.paragraphs)
          ? story.paragraphs
          : (item.description ? [item.description] : []);
        storyBox.replaceChildren();
        if (paragraphs.length) {
          for (const text of paragraphs) storyBox.append(node('p', '', text));
        } else {
          storyBox.append(node('small', '', '已收錄的資料未附文字介紹。'));
        }
      })
      .catch(() => {
        if (!sheet.open) return;
        loadingNote.hidden = true;
        if (!item.description) {
          storyBox.replaceChildren(node('small', '', '暫時未能讀取機構介紹。'));
        }
      });
  }
}

function enableWaitRailDrag(rail, outliers, nearestId, onSelect) {
  rail.classList.add('is-draggable');
  let swallowClick = false;
  rail.addEventListener('dragstart', event => event.preventDefault());
  rail.addEventListener('click', event => {
    if (swallowClick && event.detail > 0) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  rail.addEventListener('pointerdown', down => {
    if (!down.isPrimary) return;
    swallowClick = false;
    // Touch and trackpad scrolling already support momentum and scroll snap.
    if (down.pointerType !== 'mouse' || down.button !== 0 || rail.scrollWidth <= rail.clientWidth) return;
    const listeners = new AbortController();
    const options = {signal: listeners.signal};
    const startLeft = rail.scrollLeft;
    const startingId = nearestId();
    const startIndex = outliers.findIndex(item => item.id === startingId);
    let dragging = false;

    function move(event) {
      if (event.pointerId !== down.pointerId) return;
      if (!(event.buttons & 1)) return finish();
      const dx = event.clientX - down.clientX;
      if (!dragging) {
        if (Math.abs(dx) < 6 || Math.abs(dx) <= Math.abs(event.clientY - down.clientY)) return;
        dragging = true;
        swallowClick = true;
        rail.classList.add('is-dragging');
        rail.setPointerCapture(down.pointerId);
      }
      rail.scrollLeft = startLeft - dx;
    }

    function finish(event) {
      if (event?.pointerId != null && event.pointerId !== down.pointerId) return;
      listeners.abort();
      if (!dragging) return;
      let targetId = nearestId();
      const dx = event?.type === 'pointerup' ? event.clientX - down.clientX : 0;
      // A short intentional swipe advances one card. Long drags can cross several.
      if (Math.abs(dx) >= 40 && targetId === outliers[startIndex]?.id) {
        targetId = outliers[startIndex - Math.sign(dx)]?.id || targetId;
      }
      if (rail.hasPointerCapture(down.pointerId)) rail.releasePointerCapture(down.pointerId);
      // Settle at the intended card before handing control back to native snap.
      onSelect(targetId, 'instant');
      rail.classList.remove('is-dragging');
    }

    window.addEventListener('pointermove', move, options);
    window.addEventListener('pointerup', finish, options);
    window.addEventListener('pointercancel', finish, options);
    window.addEventListener('blur', finish, options);
    rail.addEventListener('lostpointercapture', finish, options);
  });
}

function waitShowcase(outliers, species, onSelect, onStory) {
  const section = node('section', 'mi-wait-showcase');
  const heading = node('div', 'mi-wait-heading');
  const kicker = node('h4', 'mi-wait-kicker', '認識圖中的毛孩');
  const counter = node('span', 'mi-wait-count');
  let lastOutlierId = outliers[0]?.id;
  const back = button('mi-wait-back', `返回前 ${outliers.length} 名`, () => {
    onSelect(lastOutlierId, 'instant');
    rail.focus({preventScroll: true});
  });
  back.hidden = true;
  heading.append(kicker, counter, back);
  const rail = node('div', 'mi-wait-rail');
  rail.tabIndex = 0;
  rail.setAttribute('role', 'group');
  rail.setAttribute('aria-label', '等待領養的動物卡片');
  const individual = node('div', 'mi-wait-individual');
  individual.hidden = true;
  section.append(heading, rail, individual);
  function makeCard(item) {
    const name = item.name || '名稱未公佈';
    const card = node('article', 'mi-wait-pet-card');
    card.dataset.listingId = item.id;
    card.setAttribute('aria-label', name);
    const photo = node('div', 'mi-wait-photo');
    photo.setAttribute('aria-hidden', 'true');
    photo.innerHTML = item.species === 'cat' ? ICONS.cat : item.species === 'dog' ? ICONS.dog : ICONS.paw;
    const image = imageAsset(item.photo_url, '');
    if (image) photo.append(image);
    const body = node('div', 'mi-wait-body');
    const title = node('div', 'mi-wait-title');
    title.append(node('strong', '', name), node('span', 'mi-wait-pill', `已過 ${elapsedLabel(item)}`));
    const meta = [{cat:'貓咪', dog:'狗狗'}[item.species], item.age_label, item.organisation].filter(Boolean).join(' · ');
    body.append(title, node('p', 'mi-wait-ask', '「可以領養我嗎？」'), node('small', '', meta));
    const actions = node('div', 'mi-wait-actions');
    const explore = node('a', 'mi-wait-adopt-cta');
    const params = new URLSearchParams({focus: item.id, from: 'outliers'});
    if (species) params.set('return_species', species);
    explore.href = '#discover?' + params;
    explore.innerHTML = ICONS.paw;
    explore.append('去探索認識牠');
    explore.setAttribute('aria-label', `去探索認識牠：${name}`);
    explore.addEventListener('click', () => onSelect(item.id));
    const story = button('mi-wait-story-btn', '查看故事', () => onStory(item));
    story.setAttribute('aria-label', `查看故事：${name}`);
    actions.append(explore, story);
    body.append(actions);
    card.append(photo, body);
    return card;
  }

  const cards = new Map();
  for (const item of outliers) {
    const card = makeCard(item);
    cards.set(item.id, card);
    rail.append(card);
  }

  let frame = 0, scrollTarget = '';
  function nearestId() {
    const centreX = rail.getBoundingClientRect().left + rail.clientWidth / 2;
    let nearest, distance = Infinity;
    for (const [id, card] of cards) {
      const rect = card.getBoundingClientRect();
      const gap = Math.abs(rect.left + rect.width / 2 - centreX);
      if (gap < distance) { nearest = id; distance = gap; }
    }
    return nearest;
  }
  if (cards.size > 1) enableWaitRailDrag(rail, outliers, nearestId, onSelect);
  function syncScroll() {
    frame = 0;
    if (!rail.clientWidth) return;
    const nearest = nearestId();
    // Scrolling to a distant red point can pass several other cards.
    if (scrollTarget && scrollTarget !== nearest) return;
    scrollTarget = '';
    if (nearest && !cards.get(nearest).classList.contains('is-selected')) onSelect(nearest);
  }
  rail.addEventListener('scroll', () => {
    if (!frame) frame = requestAnimationFrame(syncScroll);
  }, {passive:true});
  for (const type of ['pointerdown', 'wheel', 'keydown']) {
    rail.addEventListener(type, () => { scrollTarget = ''; }, {passive:true});
  }
  return {section, select(item, scroll) {
    const id = item.id;
    const card = cards.get(id);
    rail.hidden = counter.hidden = !card;
    individual.hidden = Boolean(card);
    back.hidden = Boolean(card) || !cards.size;
    for (const [key, element] of cards) {
      element.classList.toggle('is-selected', key === id);
      if (key === id) element.setAttribute('aria-current', 'true');
      else element.removeAttribute('aria-current');
    }
    if (!card) {
      scrollTarget = '';
      if (individual.firstElementChild?.dataset.listingId !== id) {
        const selected = makeCard(item);
        selected.classList.add('is-selected');
        selected.setAttribute('aria-current', 'true');
        individual.replaceChildren(selected);
      }
      return;
    }
    individual.replaceChildren();
    lastOutlierId = id;
    counter.textContent = `${outliers.findIndex(item => item.id === id) + 1} / ${cards.size}`;
    if (!scroll || !rail.clientWidth) return;
    scrollTarget = id;
    const offset = card.getBoundingClientRect().left - rail.getBoundingClientRect().left;
    const left = rail.scrollLeft + offset - (rail.clientWidth - card.offsetWidth) / 2;
    rail.scrollTo({left, behavior: scroll});
  }};
}

function renderScatterChart(root, waiting, openProfile, api, currentSpecies) {
  const points = (waiting.points || []).filter(
    item => item.id && supportedDuration(item.wait_days) && ['young', 'adult', 'senior'].includes(item.age_band),
  );
  const missingStart = waiting.missing_start ?? 0;
  const missingAge = waiting.missing_age ?? 0;
  const total = (waiting.points?.length ?? 0) + missingStart + missingAge;
  const exclusions = [];
  if (missingStart) exclusions.push(`${format(missingStart)} 則缺起算日期`);
  if (missingAge) exclusions.push(`${format(missingAge)} 則無法劃分年齡組`);
  const block = panel('從救援或收容到觀察日，過了多久？');
  if (!points.length) {
    const notice = node('div', 'mi-callout');
    notice.append(
      node('h4', '', '這個篩選暫無可繪圖的檔案'),
      node('p', '', exclusions.length
        ? `共 ${format(total)} 則檔案，${exclusions.join('，')}。可切換物種或機構。`
        : '可切換物種或機構查看其他檔案。'),
    );
    block.append(notice);
    root.append(block);
    return;
  }

  const rawMax = points.reduce((max, item) => Math.max(max, item.wait_days), 0);
  const outliers = points.filter(item => item.is_outlier);
  const overThousand = points.filter(item => item.wait_days > 1000).length;
  const organisations = new Set(points.map(item => item.organisation_id || item.organisation).filter(Boolean));
  const share = format(Math.round(1000 * points.length / total) / 10);
  const sample = `${format(total)} 則檔案中，${format(points.length)} 則可計算（${share}%）`;
  const sources = organisations.size ? `，來自 ${format(organisations.size)} 家機構` : '';
  const threshold = overThousand ? `${format(overThousand)} 則超過 1,000 天` : '沒有超過 1,000 天的個案';
  block.append(node('p', 'mi-scatter-sample', `${sample}${sources}。${threshold}。`));

  const methodology = node('details', 'mi-table mi-scatter-method');
  methodology.append(node('summary', '', '觀察日期及計算方法'));
  const dates = new Map();
  for (const item of points) {
    const date = item.reference_date || item.snapshot_date;
    if (date) dates.set(date, (dates.get(date) || 0) + 1);
  }
  const observations = [...dates.keys()].sort().map(date => `${date}（${format(dates.get(date))} 則）`);
  if (observations.length) methodology.append(node('p', '', `官網觀察日為 ${observations.join('、')}。`));
  const estimates = points.filter(item => item.intake_precision === 'month').length;
  const precision = estimates ? `其中 ${format(estimates)} 則只記載起算月份，按天數範圍的中點估算。` : '';
  methodology.append(node('p', '', `日數算至各自的觀察日，可能包括治療和暫養期。${precision}`));
  if (exclusions.length) methodology.append(node('p', '', `${exclusions.join('，')}，均未計入圖表及中位數。`));
  const marks = new Map();
  const laneW = 176;
  const left = 6;
  const right = left + AGE_BAND_COLUMNS.length * laneW;
  const width = right + left;
  const height = 264;
  const top = 20;
  const bottom = height - 14;

  const step = rawMax > 1000 ? 400 : rawMax > 500 ? 200 : rawMax > 200 ? 100 : 50;
  const maxDays = Math.max(step * 2, Math.ceil(rawMax / step) * step);
  const yScale = days => bottom - ((bottom - top) * days) / maxDays;
  const bandIndex = band => AGE_BAND_COLUMNS.findIndex(col => col.key === band);

  // Preserve the exact wait on the y axis and use the age column's width to
  // separate close dates. Choose the clearest slot when the column is crowded.
  const positioned = [];
  const laneBuckets = new Map([['young', []], ['adult', []], ['senior', []]]);
  for (const item of points) laneBuckets.get(item.age_band)?.push(item);

  for (const [band, group] of laneBuckets.entries()) {
    const colIdx = bandIndex(band);
    const centerX = left + laneW * (colIdx + 0.5);
    const sorted = [...group].sort((a, b) => b.wait_days - a.wait_days);
    const placed = [];
    for (const item of sorted) {
      const py = yScale(item.wait_days);
      const radius = item.is_outlier ? 12 : 5.8;
      const maxSpread = Math.floor(laneW / 2 - radius - 2);
      const preferred = deterministicJitter(item.id) * maxSpread * 2;
      let bestGap = -Infinity, bestOffset = 0;
      for (let offset = -maxSpread; offset <= maxSpread; offset++) {
        const px = centerX + offset;
        const gap = placed.reduce((minimum, p) =>
          Math.min(minimum, Math.hypot(px - p.x, py - p.y) - radius - p.radius), 6);
        if (gap > bestGap || (gap === bestGap && Math.abs(offset - preferred) < Math.abs(bestOffset - preferred))) {
          bestGap = gap;
          bestOffset = offset;
        }
      }
      const entry = {item, x: centerX + bestOffset, y: py, radius};
      placed.push(entry);
      positioned.push(entry);
    }
  }

  const wrap = node('div', 'mi-scatter-wrap');
  const viewport = node('div', 'mi-scatter-viewport');
  viewport.tabIndex = 0;
  viewport.setAttribute('role', 'region');
  viewport.setAttribute('aria-label', '等待圖，可左右捲動及縮放');
  const dayAxis = node('div', 'mi-scatter-y-axis');
  const ageAxis = node('div', 'mi-scatter-x-axis');
  const dayTicks = drawing('svg', {width: 54, height, 'aria-hidden': true});
  const ageTicks = drawing('svg', {width, height: 38, 'aria-hidden': true});
  dayAxis.append(dayTicks);
  ageAxis.append(ageTicks);
  const tooltip = node('div', 'mi-scatter-tooltip');
  tooltip.hidden = true;
  tooltip.setAttribute('role', 'status');
  tooltip.setAttribute('aria-live', 'polite');

  const graph = drawing('svg', {
    viewBox: `0 0 ${width} ${height}`,
    role: 'group',
    'aria-label': '依年齡組別及距記錄起點的日數繪製的散點圖',
  });

  // Subtle alternating lane band for middle column
  graph.append(
    drawing('rect', {
      x: left + laneW,
      y: top,
      width: laneW,
      height: bottom - top,
      class: 'mi-scatter-lane',
      rx: 6,
    }),
  );

  // Keep both axes in view while the plot moves beneath them.
  const axisRows = [];
  const axisBands = [];
  const tickCount = Math.round(maxDays / step);
  for (let i = 0; i <= tickCount; i++) {
    const val = i * step;
    const y = yScale(val);
    const tick = drawing('text', {x: 47, y: val ? -1 : 4, 'text-anchor': 'end'}, format(val));
    if (val) {
      const years = val / 365.25;
      const elapsed = years >= 3 ? `${Math.floor(years)}年+` : years >= 1 ? `約${Math.round(years)}年` : `約${Math.round(val / 30.44)}月`;
      tick.append(drawing('tspan', {x: 47, dy: 13.5}, `(${elapsed})`));
    }
    graph.append(
      drawing('line', {
        x1: left,
        x2: right,
        y1: y,
        y2: y,
        class: i === 0 ? 'mi-scatter-axis' : 'mi-scatter-grid',
      }),
    );
    dayTicks.append(tick);
    axisRows.push({tick, y});
  }
  const axisLine = drawing('line', {x1: 53, x2: 53, class: 'mi-scatter-axis'});
  dayTicks.append(axisLine);

  const sortedDays = points.map(item => item.wait_days).sort((a, b) => a - b);
  const middle = Math.floor(sortedDays.length / 2);
  const median = sortedDays.length % 2 ? sortedDays[middle] : (sortedDays[middle - 1] + sortedDays[middle]) / 2;
  graph.append(
    drawing('line', {x1: left, x2: right, y1: yScale(median), y2: yScale(median), class: 'mi-scatter-median'}),
  );

  // X-axis age band labels
  for (const [idx, col] of AGE_BAND_COLUMNS.entries()) {
    const cx = left + laneW * (idx + 0.5);
    const label = drawing('g', {});
    label.append(
      drawing('text', {x: 0, y: 15, 'text-anchor': 'middle', class: 'mi-scatter-xlabel'}, col.label),
      drawing('text', {x: 0, y: 31, 'text-anchor': 'middle', class: 'mi-scatter-xsub'}, col.sub),
    );
    ageTicks.append(label);
    axisBands.push({label, cx, halfLabel: col.sub.length * 6 + 4});
  }

  let scale = 1, pinned = null, tip = null;
  function positionTip() {
    tooltip.hidden = true;
    if (!tip || !viewport.clientWidth) return;
    const x = tip.x * scale - viewport.scrollLeft;
    const y = tip.y * scale - viewport.scrollTop;
    if (x < 0 || x > viewport.clientWidth || y < 0 || y > viewport.clientHeight) return;
    tooltip.hidden = false;
    const half = tooltip.offsetWidth / 2;
    const center = Math.max(half, Math.min(wrap.clientWidth - half, viewport.offsetLeft + x));
    tooltip.style.left = `${center}px`;
    tooltip.style.top = `${y < tooltip.offsetHeight + 12 ? y + tooltip.offsetHeight + 22 : y}px`;
  }
  function showTip(entry) {
    tip = entry;
    tooltip.textContent = `${entry.item.name} · ${elapsedLabel(entry.item)}`;
    positionTip();
  }
  function hideTip(force = false) {
    if (force) pinned = null;
    if (pinned) showTip(pinned);
    else { tip = null; tooltip.hidden = true; }
  }

  function highlight(entry, {scroll = null, showTooltip = false, interactive = true} = {}) {
    const firstFocus = !graph.classList.contains('mi-point-focused');
    graph.classList.toggle('mi-point-focused', interactive);
    for (const [id, mark] of marks) {
      const selected = id === entry.item.id;
      const changed = mark.classList.contains('is-selected') !== selected;
      const pulse = (changed || (selected && firstFocus)) && mark.querySelector('.mi-dot-pulse');
      if (pulse) pulse.getAnimations?.().forEach(animation => animation.cancel());
      if (pulse && selected && interactive && !reducedMotion.matches) {
        pulse.animate?.(
          [{opacity:.9, transform:'scale(.85)'}, {opacity:0, transform:'scale(1.75)'}],
          {duration:390, easing:'ease-out'},
        );
      }
      mark.classList.toggle('is-selected', selected);
      mark.setAttribute('aria-pressed', String(selected));
    }
    showcase.select(entry.item, scroll);
    if (showTooltip) {
      pinned = entry;
      showTip(entry);
    } else if (pinned && pinned !== entry) {
      hideTip(true);
    }
  }
  function activate(entry) {
    const scroll = reducedMotion.matches ? 'instant' : 'smooth';
    highlight(entry, {scroll, showTooltip: true});
  }

  // Render normal points first, then red outlier points on top
  const ordered = [
    ...positioned.filter(p => !p.item.is_outlier),
    ...positioned.filter(p => p.item.is_outlier),
  ];
  const entriesByMark = new Map();

  for (const entry of ordered) {
    const { item, x, y } = entry;
    const isOutlier = Boolean(item.is_outlier);
    const label = `${item.name}，距記錄起點 ${elapsedLabel(item)}，選取毛孩卡片`;

    const mark = drawing('g', {
      class: `mi-scatter-dot${isOutlier ? ' is-outlier' : ''}`,
      transform: `translate(${x} ${y})`,
      role: 'button',
      tabindex: '0',
      'aria-label': label,
      'data-listing-id': item.id,
      'data-outlier': String(isOutlier),
      'data-wait-days': String(item.wait_days),
    });

    mark.append(
      drawing('path', {d: scatterHitRegion(entry, positioned), fill: 'transparent'}),
      drawing('circle', {class:'mi-dot-pulse', r:entry.radius + 2, 'pointer-events':'none', fill:'none'}),
    );
    marks.set(item.id, mark);

    if (isOutlier) {
      const face = drawing('g', {class: 'mi-dot-face', transform: 'translate(-8 -8)'});
      face.innerHTML = item.species === 'cat' ? ICONS.cat : item.species === 'dog' ? ICONS.dog : ICONS.paw;
      face.firstElementChild.setAttribute('width', '16');
      face.firstElementChild.setAttribute('height', '16');
      mark.append(
        drawing('circle', { r: 15.5, fill: 'rgba(201, 59, 43, 0.14)', class: 'mi-dot-halo' }),
        drawing('circle', {
          r: entry.radius,
          fill: '#c93b2b',
          stroke: '#fffdf8',
          'stroke-width': 2.1,
          class: 'mi-dot-core',
        }),
        face,
      );
    } else {
      mark.append(
        drawing('circle', {r: 9, fill: 'transparent', class: 'mi-dot-halo'}),
        drawing('circle', {
          r: entry.radius,
          fill: '#bfa592',
          stroke: '#fffdf8',
          'stroke-width': 1.2,
          class: 'mi-dot-core',
        }),
      );
    }

    mark.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'touch') showTip(entry);
    });
    mark.addEventListener('focus', () => showTip(entry));
    mark.addEventListener('pointerleave', () => hideTip(false));
    mark.addEventListener('blur', () => hideTip(false));

    mark.addEventListener('keydown', event => {
      if (!['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      activate(entry);
    });

    entriesByMark.set(mark, entry);
    graph.append(mark);
  }

  const tools = node('div', 'mi-scatter-tools');
  const zoomControls = node('div', 'mi-scatter-zoom');
  zoomControls.setAttribute('role', 'group');
  zoomControls.setAttribute('aria-label', '等待圖縮放');
  const smaller = button('mi-scatter-step', '−', () => gestures.zoomBy(1 / 1.25));
  const larger = button('mi-scatter-step', '＋', () => gestures.zoomBy(1.25));
  const reset = button('mi-scatter-reset', '100%', () => gestures.reset());
  smaller.setAttribute('aria-label', '縮小等待圖');
  larger.setAttribute('aria-label', '放大等待圖');
  reset.title = '還原圖表比例';
  zoomControls.append(smaller, reset, larger);
  tools.append(node('span', 'mi-scatter-guide', '左右滑動 · 雙指縮放'), zoomControls);

  function resizePlot(value) {
    scale = value;
    graph.style.width = `${width * scale}px`;
    graph.style.height = `${height * scale}px`;
    // At high magnification the plot can pan vertically within its original height.
    wrap.style.setProperty('--scatter-height', `${height * Math.min(scale, 1)}px`);
    dayTicks.setAttribute('height', height * scale);
    ageTicks.setAttribute('width', width * scale);
    axisLine.setAttribute('y1', top * scale);
    axisLine.setAttribute('y2', bottom * scale);
    for (const {tick, y} of axisRows) {
      const baseline = Math.max(16, Math.min(height * scale - 10, y * scale));
      tick.setAttribute('transform', `translate(0 ${baseline})`);
      tick.querySelector('tspan')?.setAttribute('visibility',
        (bottom - top) * scale / tickCount >= 30 ? 'visible' : 'hidden');
    }
    reset.textContent = `${Math.round(scale * 100)}%`;
    reset.setAttribute('aria-label', `目前 ${reset.textContent}，還原圖表比例`);
    smaller.disabled = scale <= MIN_SCATTER_SCALE;
    larger.disabled = scale >= MAX_SCATTER_SCALE;
  }
  function syncView() {
    dayTicks.style.transform = `translateY(${-viewport.scrollTop}px)`;
    const start = viewport.scrollLeft;
    ageTicks.style.transform = `translateX(${-start}px)`;
    for (const {label, cx, halfLabel} of axisBands) {
      const first = Math.max(start, (cx - laneW / 2) * scale);
      const last = Math.min(start + viewport.clientWidth, (cx + laneW / 2) * scale);
      // A partially visible age band still gets a complete caption if it fits.
      const visible = last - first >= 2 * halfLabel;
      label.setAttribute('visibility', visible ? 'visible' : 'hidden');
      const anchor = visible ? Math.max(first + halfLabel, Math.min(cx * scale, last - halfLabel)) : cx * scale;
      label.setAttribute('transform', `translate(${anchor} 0)`);
    }
    if (tip) positionTip();
  }
  const gestures = bindScatterViewport(viewport, {
    onScale: resizePlot,
    onViewChange: syncView,
    onTap(event, target) {
      const mark = target?.closest('.mi-scatter-dot');
      const entry = entriesByMark.get(mark);
      if (!entry) return hideTip(true);
      mark.focus({preventScroll: true});
      activate(entry);
    },
  });
  viewport.append(graph);
  wrap.append(dayAxis, viewport, ageAxis, tooltip);
  resizePlot(1);

  const byId = new Map(positioned.map(entry => [entry.item.id, entry]));
  function selectCard(id, scroll = null) {
    const entry = byId.get(id);
    if (!entry) return;
    highlight(entry, {scroll});
    gestures.reveal(entry.x, entry.y, entry.radius * scale + 4);
  }
  const showcase = waitShowcase(outliers, currentSpecies, selectCard, item => {
    hideTip(true);
    selectCard(item.id);
    openStorySheet(item, openProfile, api);
  });
  const legend = node('div', 'mi-scatter-key');
  if (outliers.length) legend.append(node('span', 'mi-scatter-legend', `天數最長前 ${outliers.length} 名`));
  legend.append(node('span', 'mi-scatter-median-label', `樣本中位數 ${format(median)} 天`));
  block.append(legend, wrap, tools, showcase.section, methodology);
  root.append(block);
  const first = byId.get((outliers[0] || points[0]).id);
  viewport.scrollLeft = first.x - viewport.clientWidth / 2;
  highlight(first, {interactive:false});
  syncView();
  const observer = new ResizeObserver(syncView);
  observer.observe(viewport);
  return {disconnect() { observer.disconnect(); gestures.stopPan(); }};
}

const flowColumns = new Map([[0,0],[1,1],[2,2],['0',0],['1',1],['2',2],['start',0],['breed',1],['end',2]]);

function flowShortLabel(label) {
  const map = {
    '官網列為待領養': '待領養',
    '可申請領養或暫養': '領養/暫養',
    '申請中／試領養': '試領養',
    '官網列為已領養': '已領養',
    '官網標註混種': '混種',
    '官網明示純種': '純種',
    '官網未明示品種類別': '未標品種',
  };
  return map[label] || label;
}

function flowColor(breed) {
  if (breed === 'mixed' || breed === 'crossbreed') return '#bf5939';
  if (['pure','purebred'].includes(breed)) return '#487d68';
  return '#947587';
}

// The API contains adjacent margins. Only use archived three-stage paths if
// their dates and every margin match the currently filtered live response.
function flowRoutes(flow, links, species, organisation) {
  const segments = links.map(link => ({ids: [link.source, link.target], breedGroup: link.breedGroup, value: link.value}));
  if (flow.observed_range !== flowSnapshotDates.join(' → ')) return segments;
  const routes = new Map();
  const margins = new Map();
  for (const [org, kind, first, breed, last, count] of flowPathCounts) {
    if ((organisation && org !== organisation) || (species && species !== kind)) continue;
    const ids = [`first:${first}`, `breed:${breed}`, `last:${last}`];
    const key = ids.join('/');
    if (!routes.has(key)) routes.set(key, {ids, breedGroup: breed, value: 0});
    routes.get(key).value += count;
    for (const pair of [ids.slice(0, 2), ids.slice(1)]) {
      const edge = pair.join('/');
      margins.set(edge, (margins.get(edge) || 0) + count);
    }
  }
  return margins.size === links.length && links.every(link => margins.get(`${link.source}/${link.target}`) === link.value)
    ? [...routes.values()] : segments;
}

function flowLayout(levels, links, routes) {
  const top = 32, gap = 24;
  const height = Math.max(280, top + Math.max(...levels.map(items => items.length)) * 48 + 44);
  const inner = height - top - 16;
  const widths = [14, 16, 14], x = [6, 164, 324];
  const items = levels.flat();
  const byId = new Map(items.map(item => [item.id, item]));
  for (const item of items) {
    const entering = links.filter(link => link.target === item.id).reduce((sum, link) => sum + link.value, 0);
    const leaving = links.filter(link => link.source === item.id).reduce((sum, link) => sum + link.value, 0);
    item.amount = Math.max(entering, leaving);
  }

  // Reserve the minimum node thickness before allocating the remaining
  // space proportionally; even a single adoption has its own touch lane.
  const scale = Math.min(...levels.map(entries => {
    let available = inner - gap * (entries.length - 1);
    let total = entries.reduce((sum, item) => sum + item.amount, 0);
    for (const item of [...entries].sort((a, b) => a.amount - b.amount)) {
      if (item.amount * available / total >= 20) break;
      available -= 20;
      total -= item.amount;
    }
    return available / total;
  }));
  levels.forEach((entries, column) => {
    const sum = entries.reduce((n, item) => n + Math.max(20, item.amount * scale), 0);
    let y = top + (inner - sum - gap * (entries.length - 1)) / 2;
    for (const item of entries) {
      const rawSize = item.amount * scale;
      item.tall = Math.max(20, rawSize);
      Object.assign(item, {x: x[column], width: widths[column], y, mid: y + item.tall / 2});
      item.input = item.output = item.mid - rawSize / 2;
      y += item.tall + gap;
    }
    // 47 viewBox units still give a 44px target in a 375px viewport.
    // Divide only the space between neighbours, keeping both bars clickable.
    const half = item => Math.max(23.5, item.tall / 2 + 2);
    const boundaries = entries.slice(1).map((entry, i) => {
      const previous = entries[i];
      if (entry.mid - previous.mid < 44) return (previous.mid + entry.mid) / 2;
      return (previous.mid + half(previous) + entry.mid - half(entry)) / 2;
    });
    entries.forEach((item, i) => {
      const lower = i ? boundaries[i - 1] : 0, upper = boundaries[i] ?? height;
      const size = Math.min(2 * half(item), upper - lower);
      item.hitY = Math.max(lower, Math.min(item.mid - size / 2, upper - size));
      item.hitHeight = size;
    });
  });
  for (const route of routes) {
    const width = route.value * scale;
    let d = '';
    route.ids.slice(1).forEach((id, i) => {
      const start = byId.get(route.ids[i]), end = byId.get(id);
      const left = start.x + start.width, right = end.x, middle = (left + right) / 2;
      const sy = start.output + width / 2, ey = end.input + width / 2;
      d += `${i ? ' L' : 'M'}${left},${sy} C${middle},${sy} ${middle},${ey} ${right},${ey}`;
      start.output += width;
      end.input += width;
    });
    route.draw = {d, width};
  }
  return {height, items};
}

function flowStageLabels(range) {
  const [first, last] = (range || '').split(' → ').map(value => new Date(value));
  if (!first || !last || !Number.isFinite(first.getTime()) || !Number.isFinite(last.getTime())) {
    return ['起點', '品種', '最新觀察'];
  }
  const days = Math.round((last - first) / 86400000);
  return [`${first.getUTCMonth() + 1}月起點`, '品種', `${last.getUTCMonth() + 1}月現況（${days}天後）`];
}

function featuredCaseEntry(story, openProfile) {
  if (!story?.id) return null;
  const card = button('mi-case-entry', '', () => openProfile(story.id));
  card.dataset.listingId = story.id;
  card.setAttribute('aria-label', `查看已領養個案 ${story.name || '動物'} 的完整檔案`);
  const thumb = imageAsset(story.photo_url, story.name || '已領養動物');
  if (thumb) {
    thumb.className = 'mi-case-thumb';
    card.append(thumb);
  } else {
    card.append(node('span', 'mi-case-thumb', ''));
  }
  const copy = node('div', 'mi-case-copy');
  const events = (story.observations || []).filter(e => e.date && e.status_label);
  const timelineText = events.map(event =>
    `${event.date.slice(5)} ${event.status_label.replace(/^官網列為/, '')}`).join(' → ');
  copy.append(
    node('span', 'mi-case-badge', '已領養個案'),
    node('strong', '', story.name || '動物個案'),
    node('small', '', timelineText),
  );
  card.append(copy, node('span', 'mi-case-cta', '查看檔案'));
  return card;
}

function flowChart(flow, waiting, priorBreed, onBreed, openProfile, species, organisation, focusState) {
  const block = panel('兩次觀察之間，領養狀態如何變化？');
  const rawNodes = new Map((flow.nodes || []).filter(item => item.id && item.label && flowColumns.has(item.column))
    .map(item => [item.id, {...item, column: flowColumns.get(item.column)}]));
  const all = [];
  for (const link of flow.links || []) {
    const first = rawNodes.get(link.source), second = rawNodes.get(link.target);
    if (!first || !second || second.column - first.column !== 1 || !finite(link.value) || link.value <= 0) continue;
    const breedGroup = link.breed_group || (first.column === 1 ? first.breed_group : second.breed_group);
    all.push({...link, breedGroup});
  }
  const routes = flowRoutes(flow, all, species, organisation);
  const summary = node('div');
  const caseEntry = featuredCaseEntry(waiting?.fallback_story, openProfile);
  const visibleBreeds = new Set(all.map(link => link.breedGroup));
  const choices = [['', '全部品種'], ...(flow.breed_options || []).filter(item => item.label && visibleBreeds.has(item.id)).map(item => [item.id, item.label])];
  let breed = choices.some(([id]) => id === priorBreed) ? priorBreed : '';
  const controls = node('div', 'mi-flow-controls');
  const chooser = select('mi-select', '按品種篩選生命流向', choices, breed, value => { breed = value; onBreed(value); draw(); });
  chooser.id = 'mi-flow-breed';
  const label = node('label', '', '品種篩選');
  label.htmlFor = chooser.id;
  controls.append(label, chooser);
  const output = node('div', 'mi-flow-output');
  block.append(summary, controls, output);
  if (caseEntry) block.append(caseEntry);

  function draw() {
    output.replaceChildren();
    const links = all.filter(link => !breed || link.breedGroup === breed);
    const paths = routes.filter(route => !breed || route.breedGroup === breed).map(route => ({...route}));
    const visibleCount = links.filter(link => rawNodes.get(link.source).column === 0).reduce((sum, link) => sum + link.value, 0);
    const laterCount = status => links.filter(link => link.target === 'last:' + status).reduce((total, edge) => total + edge.value, 0);
    const trial = laterCount('trial');
    const sub = [flow.observed_range];
    if (trial) sub.push(`${format(trial)} 則列為申請中／試領養`);
    if (!breed && flow.excluded_count) sub.push(`另有 ${format(flow.excluded_count)} 則未納入比對`);
    summary.replaceChildren(takeawayBanner('',
      `可比對 ${format(visibleCount)} 則刊登，其中 ${format(laterCount('adopted'))} 則在第二次觀察時列為已領養。`, sub.filter(Boolean).join(' · ')));
    if (caseEntry) caseEntry.hidden = Boolean(breed);
    if (!links.length) {
      const gap = node('div', 'mi-callout');
      gap.append(node('h4', '', '這個篩選範圍暫無可比對的流向'), node('p', '', '圖表需要兩次觀察能連到同一則官網刊登。可切換品種或物種重新查看。'));
      output.append(gap);
      return;
    }
    const linkedIds = new Set(links.flatMap(link => [link.source, link.target]));
    const levels = [0, 1, 2].map(stage => [...rawNodes.values()].filter(item => item.column === stage && linkedIds.has(item.id)).map(item => ({...item})));
    const {height, items} = flowLayout(levels, links, paths);
    const wrap = node('div', 'mi-plot mi-flow');
    const chart = drawing('svg', {viewBox: `0 0 344 ${height}`, role: 'group', 'aria-label': '兩次官網觀察的毛孩流向'});
    const stages = flowStageLabels(flow.observed_range);
    stages.forEach((text, i) => chart.append(drawing('text',
      {x: [6, 172, 338][i], y: 17, class: 'mi-stage-label', 'text-anchor': ['start', 'middle', 'end'][i]}, text)));
    const detail = node('div', 'mi-flow-detail');
    const reading = node('span');
    reading.setAttribute('aria-live', 'polite');
    const reset = button('mi-flow-reset', '顯示全部流向', () => {
      const previous = nodes.get(selected) || ribbons.get(selected)?.hit;
      choose(null);
      previous?.focus({preventScroll: true});
    });
    detail.append(reading, reset);
    const example = levels[1].find(item => item.id === 'breed:mixed') ||
      levels[1].reduce((best, item) => !best || item.amount > best.amount ? item : best, null);
    const scope = [species, organisation, breed].join('/');
    const previousKey = focusState.scope === scope ? focusState.key : undefined;
    let selected = focusState.key === null ? null :
      items.find(item => item.id === previousKey) || paths.find(path => path.ids.join('/') === previousKey) || example;
    let preview = null;
    const nodes = new Map(), ribbons = new Map();

    function describe(route) {
      const names = route.ids.map(id => '「' + flowShortLabel(rawNodes.get(id).label) + '」');
      const journey = names.length === 3 ? `由${names[0]}經${names[1]}到${names[2]}` : `由${names[0]}到${names[1]}`;
      return `${journey}：共 ${format(route.value)} 則刊登`;
    }

    function choose(item) {
      selected = selected === item ? null : item;
      focusState.scope = scope;
      focusState.key = selected?.id ?? selected?.ids.join('/') ?? null;
      preview = null;
      update();
    }

    function update() {
      const active = preview || selected;
      const connected = new Set();
      for (const [route, {path, hit}] of ribbons) {
        const related = active === route || route.ids.includes(active?.id);
        if (related) route.ids.forEach(id => connected.add(id));
        path.setAttribute('opacity', active ? (related ? '.85' : '.13') : '.52');
        path.classList.toggle('is-selected', selected === route);
        hit.setAttribute('aria-pressed', String(selected === route));
      }
      for (const [item, control] of nodes) {
        control.setAttribute('aria-pressed', String(selected === item));
        control.classList.toggle('is-muted', Boolean(active) && !connected.has(item.id));
        control.classList.toggle('is-on-path', active === item || Boolean(active?.ids?.includes(item.id)));
      }
      detail.hidden = !active;
      reset.hidden = !selected;
      reading.textContent = !active ? '' : active.ids ? describe(active)
        : `${flowShortLabel(active.label)}：${format(active.amount)} 則刊登。已標示經過這個節點的流向。`;
    }

    function hover(control, item) {
      // Merely scrolling content under a stationary mouse must not undo
      // a touch selection or reopen a detail the user just dismissed.
      control.addEventListener('pointermove', event => {
        if (event.pointerType === 'mouse' && !event.buttons && preview !== item) { preview = item; update(); }
      });
      control.addEventListener('pointerleave', () => {
        if (preview === item) { preview = null; update(); }
      });
    }

    function keyActivate(event, item) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        choose(item);
      }
    }

    // Visible bands sit above the enlarged transparent targets, so a tap
    // directly on a narrow ribbon always takes priority over nearby padding.
    const hitLayer = drawing('g', {}), ribbonLayer = drawing('g', {class:'mi-flow-paths'});
    chart.append(hitLayer, ribbonLayer);
    for (const route of [...paths].sort((a, b) => b.value - a.value)) {
      const hit = drawing('path', {d: route.draw.d, fill: 'none', stroke: 'transparent', class: 'mi-flow-ribbon-hit',
        'stroke-width': Math.max(22, route.draw.width), role: 'button', tabindex: '0', 'aria-label': describe(route)});
      const path = drawing('path', {d: route.draw.d, fill: 'none', stroke: flowColor(route.breedGroup), class: 'mi-flow-ribbon',
        'stroke-width': Math.max(1.5, route.draw.width), 'aria-hidden': 'true'});
      hit.addEventListener('click', () => choose(route));
      hit.addEventListener('keydown', event => keyActivate(event, route));
      hit.addEventListener('focus', () => path.classList.add('is-focused'));
      hit.addEventListener('blur', () => path.classList.remove('is-focused'));
      path.addEventListener('click', () => choose(route));
      hover(hit, route);
      hover(path, route);
      ribbons.set(route, {path, hit});
      hitLayer.append(hit);
      ribbonLayer.append(path);
    }
    for (const item of items) {
      const control = drawing('g', {class: 'mi-flow-node', role: 'button', tabindex: 0, 'data-node': item.id, 'data-stage': item.column,
        'aria-label': `${stages[item.column]}，${item.label}，${format(item.amount)} 則刊登`});
      const text = `${flowShortLabel(item.label)} ${format(item.amount)}`;
      const chipWidth = 12 + Array.from(text).reduce((w, c) => w + (c.charCodeAt(0) > 255 ? 13 : 7.7), 0);
      const chipX = [item.x + item.width + 3, item.x + item.width / 2 - chipWidth / 2, item.x - 3 - chipWidth][item.column];
      const xMin = Math.min(item.x - 2, chipX), xMax = Math.max(item.x + item.width + 2, chipX + chipWidth);
      control.append(drawing('rect', {class: 'mi-flow-node-hit', x: xMin, y: item.hitY, width: xMax - xMin, height: item.hitHeight, fill: 'transparent'}),
        drawing('rect', {x: item.x, y: item.y, width: item.width, height: item.tall, rx: 3, fill: item.column === 1 ? flowColor(item.breed_group) : '#8b7366'}),
        drawing('rect', {class: 'mi-flow-chip', x: chipX, y: item.mid - 11, width: chipWidth, height: 22, rx: 11}),
        drawing('text', {x: chipX + chipWidth / 2, y: item.mid + 4.2, 'text-anchor': 'middle'}, text));
      control.addEventListener('click', () => choose(item));
      hover(control, item);
      control.addEventListener('keydown', event => keyActivate(event, item));
      nodes.set(item, control);
      chart.append(control);
    }
    wrap.append(chart);
    const table = node('table', 'mi-flow-table');
    table.setAttribute('aria-label', '流向圖的路徑與毛孩數目');
    const head = node('thead'), header = node('tr');
    const complete = paths.every(route => route.ids.length === 3);
    for (const text of [...(complete ? ['起點', '品種', '現況'] : ['由', '到']), '刊登數']) {
      const column = node('th', '', text);
      column.scope = 'col';
      header.append(column);
    }
    head.append(header);
    const body = node('tbody');
    for (const route of paths) {
      const row = node('tr');
      for (const id of route.ids) row.append(node('td', '', flowShortLabel(rawNodes.get(id).label)));
      row.append(node('td', '', format(route.value)));
      body.append(row);
    }
    table.append(head, body);
    const details = node('details', 'mi-table');
    details.append(node('summary', '', complete ? '查看完整路徑計數表' : '查看已核對的分段計數'), table);
    output.append(wrap, detail, details);
    update();
  }
  draw();
  return block;
}

function monthIndex(value) {
  const match = /^([0-9]{4})-(0[1-9]|1[0-2])$/.exec(value || '');
  return match ? Number(match[1]) * 12 + Number(match[2]) - 1 : null;
}

function monthLabel(period) {
  const [year, month] = period.split('-');
  return `${year}年${Number(month)}月`;
}

function trendChart(data, species, lastMonth, onMonth) {
  const block = node('section', 'mi-panel mi-trend-panel');
  const attribution = node('footer', 'mi-trend-source');
  const publisher = data.timeline_source_label || '香港拯救貓狗協會每月領養報告';
  function showSource(url) {
    const link = source(publisher + ' ↗', url);
    attribution.replaceChildren(node('span', '', '統計來源'), link || node('span', '', publisher));
  }
  const rows = (data.timeline || []).map(row => ({...row,index:monthIndex(row.period)})).filter(row => row.index !== null).sort((a,b) => a.index - b.index);
  const series = [{key:'cat',label:'貓',color:'#ab482c'},{key:'dog',label:'狗',color:'#3c7767'}].filter(item => !species || item.key === species);
  const values = rows.flatMap(row => series.map(item => row[item.key])).filter(finite);
  if (!values.length) {
    showSource(data.timeline_source_url);
    block.append(node('h3','','每月領養趨勢'), node('p','','這個物種暫無可顯示的月度資料。'), attribution);
    return block;
  }
  const latestRow = rows.at(-1);
  const rowSum = row => series.reduce((sum, item) => sum + row[item.key], 0);
  const completeRows = rows.filter(row => series.every(item => finite(row[item.key])));
  const peak = Math.max(...completeRows.map(rowSum));
  const peaks = completeRows.filter(row => rowSum(row) === peak);
  const highlight = node('div', 'mi-trend-highlight');
  highlight.setAttribute('aria-live','polite');
  highlight.setAttribute('aria-atomic','true');
  block.append(highlight);
  const first = rows[0].index;
  const last = rows.at(-1).index;
  const left = 31, right = 330, top = 14, bottom = 184;
  const tickSize = Math.max(5, Math.ceil(Math.max(...values) / 4 / 5) * 5);
  const vertical = value => bottom - (bottom - top) * value / (tickSize * 4);
  const horizontal = index => left + (right - left) * (index - first) / Math.max(1,last - first);
  const plot = node('div','mi-plot mi-trend');
  const graph = drawing('svg',{viewBox:'0 0 344 224',role:'img','aria-label':'月度領養折線圖，可左右滑動或使用下方月份控制查閱'});
  for (let index=0;index<=4;index++) {
    const value = index * tickSize;
    const y = vertical(value);
    graph.append(drawing('line',{x1:left,x2:right,y1:y,y2:y,class:'mi-gridline'}),drawing('text',{x:left-5,y:y+3,'text-anchor':'end'},format(value)));
  }
  const visibleTicks = [0, Math.floor((rows.length - 1) / 2), rows.length - 1];
  for (const index of new Set(visibleTicks)) {
    const row = rows[index];
    graph.append(drawing('text',{x:horizontal(row.index),y:206,'text-anchor':index===0?'start':index===rows.length-1?'end':'middle'},row.period));
  }
  const lines = drawing('g', {class:'mi-trend-lines'});
  graph.append(lines);
  for (const item of series) {
    const steps = [];
    let previous = null;
    for (const row of rows) {
      const value = row[item.key];
      if (!finite(value)) { previous = null; continue; }
      const x = horizontal(row.index), y = vertical(value);
      steps.push(`${previous !== null && row.index === previous + 1 ? 'L' : 'M'}${x},${y}`);
      const point = drawing('circle',{cx:x,cy:y,r:3.5,fill:item.color, class:'mi-trend-point'});
      point.style.setProperty('--mi-lag', `${55 + Math.round((x - left) / (right - left) * 475)}ms`);
      graph.append(point);
      previous = row.index;
    }
    lines.append(drawing('path',{d:steps.join(' '),stroke:item.color,class:'mi-series'}));
  }
  const guide = drawing('line',{x1:0,x2:0,y1:top,y2:bottom,class:'mi-active-line'});
  const marker = drawing('g',{'aria-hidden':'true', class:'mi-trend-marker'});
  graph.append(guide,marker);
  const tooltip = node('div','mi-trend-tip');
  tooltip.setAttribute('aria-hidden','true');
  tooltip.hidden = true;
  plot.append(graph,tooltip);
  const controls = node('div','mi-month-controls');
  let selectedRow = null;
  const month = select('mi-select','切換月份',rows.map(row => [row.period,monthLabel(row.period)]),lastMonth,value => choose(rows.find(row => row.period === value)));
  month.id = 'mi-trend-month';
  const previous = button('mi-month-step', '◀', () => choose(rows[month.selectedIndex - 1]));
  const next = button('mi-month-step', '▶', () => choose(rows[month.selectedIndex + 1]));
  previous.setAttribute('aria-label', '上一月');
  next.setAttribute('aria-label', '下一月');
  controls.append(previous, month, next);

  function choose(row, scrubbing = false) {
    if (!row || selectedRow === row) return;
    selectedRow = row;
    onMonth(row.period);
    month.value = row.period;
    previous.disabled = row === rows[0];
    next.disabled = row === latestRow;
    const report = node('div', 'mi-trend-report');
    const date = node('h3', 'mi-trend-date');
    date.innerHTML = ICONS.paw;
    date.append(monthLabel(row.period));
    const total = node('p', 'mi-trend-total');
    const complete = series.every(item => finite(row[item.key]));
    if (complete) {
      const animal = species ? series[0].label : '毛孩';
      total.append(node('strong', '', format(rowSum(row))), `隻${animal}經協會找到家`);
      const atPeak = peaks.includes(row);
      const comparison = atPeak ? (peaks.length > 1 ? '並列期內最高' : '期內最高')
        : `期內最高 ${format(peak)} 隻`;
      date.append(node('span', atPeak ? 'is-peak' : '', comparison));
    } else {
      total.textContent = series.some(item => finite(row[item.key])) ? '本月只有部分紀錄' : '本月領養數字未收錄';
    }
    report.append(date, total);
    if (series.length > 1) {
      const legend = node('div', 'mi-legend');
      for (const item of series) {
        const key = node('span');
        const chip = node('i');
        chip.style.backgroundColor = item.color;
        const value = row[item.key];
        key.append(chip, item.label, finite(value) ? node('strong', '', format(value)) : '未收錄');
        if (finite(value)) key.append('隻');
        legend.append(key);
      }
      report.append(legend);
    }
    if (!scrubbing && highlight.isConnected) report.classList.add('mi-changed');
    highlight.replaceChildren(report);
    const x = horizontal(row.index);
    guide.style.transform = `translateX(${x}px)`;
    marker.replaceChildren();
    for (const item of series) {
      if (finite(row[item.key])) marker.append(drawing('circle',{cx:x,cy:vertical(row[item.key]),r:6,fill:item.color,stroke:'#fff9f1','stroke-width':1.5}));
    }
    // Gap months have no source URL. Never send them to a different year's report.
    const reportUrl = row.source_url || rows.find(r => r.source_url && r.period.slice(0,4) === row.period.slice(0,4))?.source_url;
    showSource(reportUrl || (row === latestRow ? data.timeline_source_url : null));
  }
  function chooseAt(clientX) {
    const box = graph.getBoundingClientRect();
    if (!box.width) return;
    const x = (clientX - box.left) / box.width * graph.viewBox.baseVal.width;
    const closest = rows.reduce((best,row) => Math.abs(horizontal(row.index) - x) < Math.abs(horizontal(best.index) - x) ? row : best);
    plot.classList.add('is-scrubbing');
    if (selectedRow === closest && !tooltip.hidden) return;
    choose(closest, true);
    const anchor = horizontal(closest.index) / graph.viewBox.baseVal.width;
    tooltip.textContent = [monthLabel(closest.period), ...series.map(
      item => `${item.label} ${format(closest[item.key])}`,
    )].join(' · ');
    tooltip.hidden = false;
    // Leave the top of the plot clear whenever the active value is high.
    tooltip.classList.toggle('is-low', series.some(item => finite(closest[item.key]) && vertical(closest[item.key]) < 42));
    tooltip.style.left = `${Math.min(1, Math.max(0, anchor)) * 100}%`;
    tooltip.style.transform = `translateX(${-anchor * 100}%)`;
  }
  let gesture = null;
  graph.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    gesture = {id:event.pointerId, x:event.clientX, y:event.clientY, scrub:event.pointerType === 'mouse'};
    graph.setPointerCapture(event.pointerId);
    if (gesture.scrub) chooseAt(event.clientX);
  });
  graph.addEventListener('pointermove', event => {
    if (gesture?.id !== event.pointerId) return;
    if (!gesture.scrub) {
      const dx = Math.abs(event.clientX - gesture.x), dy = Math.abs(event.clientY - gesture.y);
      if (Math.max(dx, dy) < 5) return;
      if (dy > dx) { gesture = null; return; }
      gesture.scrub = true;
    }
    chooseAt(event.clientX);
  });
  // Once a one-finger gesture belongs to the chart, consume its native pan.
  // A browser treating it as a fling can consume the next tap to stop scrolling.
  graph.addEventListener('touchmove', event => {
    if (gesture?.scrub && event.touches.length === 1 && event.cancelable) event.preventDefault();
  }, {passive:false});
  graph.addEventListener('pointerup', event => {
    if (gesture?.id !== event.pointerId) return;
    chooseAt(event.clientX);
    endScrub(event);
  });
  function endScrub(event) {
    if (gesture?.id !== event.pointerId) return;
    gesture = null;
    plot.classList.remove('is-scrubbing');
    tooltip.hidden = true;
  }
  graph.addEventListener('lostpointercapture', endScrub);
  graph.addEventListener('pointercancel', endScrub);
  choose(rows.find(row => row.period === lastMonth) || latestRow);

  const details = node('details','mi-table');
  details.append(node('summary','','查看月份數據表'));
  const table = node('table');
  table.setAttribute('aria-label','機構月份領養數據');
  const head = node('thead');
  const headings = node('tr');
  for (const name of ['月份',...series.map(item => item.label)]) { const label = node('th','',name); label.scope = 'col'; headings.append(label); }
  head.append(headings);
  const body = node('tbody');
  for (const row of rows) {
    const item = node('tr');
    item.append(node('td','',row.period),...series.map(entry => node('td','',format(row[entry.key]))));
    body.append(item);
  }
  table.append(head,body);
  details.append(table);
  block.append(plot,controls,details,attribution);
  return block;
}

const SAMPLE_PAGE_SIZE = 10;

function samplePhoto(item) {
  const frame = node('span', 'mi-profile-photo');
  const url = previewPhotoUrl(item.photo_url, 'thumb');
  const fallback = () => frame.replaceChildren(petSymbol(item.species));
  if (url) {
    const img = node('img');
    img.alt = '';
    img.width = img.height = 56;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('load', () => img.classList.add('is-ready'), {once:true});
    img.addEventListener('error', fallback, {once:true});
    frame.append(img);
    img.src = url;
  } else {
    fallback();
  }
  return frame;
}

function sampleRow(item, index, openProfile, showStatus) {
  const row = button('mi-profile', '', () => openProfile(item.id, item));
  row.dataset.listingId = item.id;
  row.style.setProperty('--mi-lag', `${Math.min(5, index) * 20}ms`);
  const copy = node('span', 'mi-profile-copy');
  copy.append(node('strong', '', item.name || '未命名'),
    node('small', '', item.species === 'unknown' ? '物種待核對' : petListMeta(item)));
  if (showStatus) {
    const status = item.status === 'unknown' ? '領養狀態待核對' : item.status_label;
    copy.append(node('small', 'mi-record-status', [status, item.snapshot_date && `觀察於 ${item.snapshot_date}`].filter(Boolean).join(' · ')));
  }
  const arrow = node('span', 'mi-profile-arrow');
  arrow.setAttribute('aria-hidden', 'true');
  row.append(samplePhoto(item), copy, arrow);
  return row;
}

function listingSample(root, scope, openProfile, api, filters, onFirstPage) {
  const title = scope || ({cat:'待領養貓咪', dog:'待領養狗狗'}[filters.species] || '待領養動物');
  const heading = node('h4', 'mi-sample-heading');
  const count = node('span', 'mi-sample-count');
  heading.append(node('span', '', title), count);
  heading.tabIndex = -1;
  const list = node('div', 'mi-sample-list');
  const note = node('p', 'mi-note');
  note.setAttribute('role', 'status');
  const more = button('mi-list-more', '顯示更多檔案', load);
  let page = 0;
  root.replaceChildren(heading, list, note, more);
  async function load(event) {
    if (more.disabled) return;
    const keyboard = event?.detail === 0;
    more.disabled = true;
    more.hidden = !page;
    more.textContent = '正在讀取檔案…';
    note.hidden = Boolean(page);
    note.textContent = page ? '' : '正在讀取檔案…';
    list.setAttribute('aria-busy', 'true');
    try {
      const result = await api.get('/api/listings', {...filters, page:page + 1, page_size:SAMPLE_PAGE_SIZE});
      // The filter may have changed while this page was in flight.
      if (!root.contains(list) || !root.isConnected) return;
      if (!page) {
        onFirstPage?.(result);
        if (filters.edition === 'latest') filters.edition = result.release_date;
      }
      const rows = result.items.map((item, index) => sampleRow(item, index, openProfile, Boolean(filters.status)));
      list.append(...rows);
      if (keyboard) rows[0]?.focus({preventScroll:true});
      page++;
      count.textContent = `共 ${format(result.total)} 則`;
      note.hidden = result.total > 0;
      note.textContent = note.hidden ? '' : '這個篩選暫無符合的檔案。';
      more.textContent = '顯示更多檔案';
      more.hidden = !result.items.length || list.childElementCount >= result.total;
    } catch {
      if (!root.contains(list) || !root.isConnected) return;
      note.hidden = false;
      note.textContent = '暫時未能讀取這一頁檔案。';
      more.textContent = '重新載入檔案';
      more.hidden = false;
    } finally {
      list.removeAttribute('aria-busy');
      more.disabled = false;
    }
  }
  load();
}

// The directory covers every published status. Chart counts have stricter
// eligibility rules and must never be used to infer the size of the directory.
function organisationPicker(organisations, tab, selected, change) {
  const group = {
    outliers: ['waiting_count', '可繪圖', '可查看等待圖'],
    flow: ['flow_count', '可比對', '可查看跨期流向'],
    age: ['listed_count', '待領養', '有待領養檔案'],
  }[tab];
  const key = group?.[0] || 'record_count';
  const total = organisations.reduce((sum, org) => sum + org[key], 0);
  const label = group && finite(total) ? `全部機構 · ${format(total)} 則${group[1]}` : '全部機構';
  const picker = select('mi-select', '按機構篩選', [['', label]], '', change);
  const available = node('optgroup'), archive = node('optgroup');
  available.label = group?.[2] || '收錄機構';
  archive.label = '查閱機構檔案';
  for (const org of organisations) {
    if (org.record_count === 0 && !org[key] && org.id !== selected && tab !== 'map') continue;
    const chart = group && org[key] > 0;
    const count = chart ? org[key] : org.record_count;
    const suffix = group && finite(count) && (chart || org.id !== selected)
      ? `（${format(count)} 則${chart ? '' : '檔案'}）` : '';
    const option = new Option(org.name + suffix, org.id);
    if (!group) picker.append(option);
    else (chart ? available : archive).append(option);
  }
  for (const section of [available, archive]) if (section.childElementCount) picker.append(section);
  picker.value = selected;
  return picker;
}

function archiveList(root, openProfile, api, species, organisation) {
  const form = node('form', 'mi-archive-search');
  form.setAttribute('role', 'search');
  const query = node('input');
  query.type = 'search';
  query.maxLength = 100;
  query.placeholder = '名字、機構或地區';
  query.setAttribute('aria-label', '搜尋收錄檔案');
  const edition = select('mi-select', '選擇名錄版本', [['latest', '最新名錄']], 'latest', () => {
    const keepUnclassified = status.value === 'unclassified';
    updateStatuses();
    if (keepUnclassified && status.querySelector('option[value="unclassified"]')) status.value = 'unclassified';
    search();
  });
  const status = select('mi-select', '篩選領養狀態', [['all', '全部狀態']], 'all', search);
  let editions = [];
  function updateStatuses() {
    const version = editions.find(item => item.date === edition.value);
    const choices = (version?.statuses || []).map(item => {
      const label = item.key === 'unknown' ? '領養狀態待核對' : item.label.replace(/^官網列為/, '');
      return new Option(`${label}（${format(item.count)}）`, item.key);
    });
    const other = version?.unclassified_count || 0;
    status.replaceChildren(new Option(other ? '貓狗全部狀態' : '全部狀態', 'all'));
    if (other) status.append(new Option(`物種待核對（${format(other)}）`, 'unclassified'));
    const group = node('optgroup');
    group.label = '領養狀態';
    group.append(...choices);
    status.append(group);
    status.hidden = !other && choices.length < 2;
  }
  function setEditions(result) {
    if (editions.length || !result.editions?.length) return;
    editions = result.editions;
    edition.replaceChildren(...editions.map(item => new Option(`${item.date} 名錄`, item.date)));
    edition.value = result.release_date;
    edition.disabled = editions.length < 2;
    updateStatuses();
  }
  const submit = node('button', 'mi-search-submit', '搜尋');
  submit.type = 'submit';
  const versions = node('div', 'mi-archive-versions');
  versions.append(edition, status);
  form.append(versions, query, submit);
  const results = node('section', 'mi-samples mi-archive-results');
  root.append(form, results);
  function search() {
    const q = query.value.trim();
    const historical = editions.length && edition.value !== editions[0].date;
    // A previous edition must show its own status and original, not today's story.
    const show = historical ? (_id, item) => openStorySheet(item, openProfile, null, true) : openProfile;
    const unclassified = status.value === 'unclassified';
    const title = unclassified ? '物種待核對' : q ? '搜尋結果' : '收錄檔案';
    listingSample(results, title, show, api, {
      species: unclassified ? 'unknown' : species, organisation_id:organisation,
      status: unclassified ? 'all' : status.value, edition:edition.value, q,
    }, setEditions);
  }
  form.addEventListener('submit', event => { event.preventDefault(); search(); });
  query.addEventListener('input', () => { if (!query.value) search(); });
  search();
}

function coverageMessage(tab, data, org, species) {
  if (!org) return '';
  if (org.record_count === 0 && species) return `這家機構尚未收錄${species === 'cat' ? '貓咪' : '狗狗'}檔案。`;
  if (tab === 'outliers') {
    const waiting = data.waiting;
    if (waiting?.valid_count !== 0) return '';
    if (waiting.missing_start || waiting.missing_age) {
      const reasons = [];
      if (waiting.missing_start) reasons.push(`${format(waiting.missing_start)} 則缺少救援或收容日期`);
      if (waiting.missing_age) reasons.push(`${format(waiting.missing_age)} 則無法劃分年齡組`);
      return `待領養檔案中，${reasons.join('，')}，未計入等待圖。`;
    }
    if (org.record_count && org.unknown_count === org.record_count) {
      return '最新名錄的領養狀態待核對，未計入等待圖。';
    }
    return '這家機構的收錄檔案均未列為待領養，無法計算等待天數。';
  }
  if (tab === 'flow' && data.flow?.included_count === 0) return '兩期官網紀錄中，沒有符合跨期比對條件的刊登。';
  if (tab === 'age' && data.total === 0) return '這家機構在最新名錄中沒有列為待領養的檔案。';
  if (tab === 'map' && !data.centres?.length) return '尚未收錄這家機構的實體中心位置。';
  return '';
}

export function mountInsights(root, {api, openProfile, initialDashboard, initialRoute = {}, onRouteChange}) {
  ensureStylesheet('/static/insights.css', 'waiting-for-home-insights-css').catch(() => {});
  const screen = node('section','mobile-insights');
  const header = node('header','mi-header');
  header.append(node('h2','','領養數據'));
  const tabs = node('div','mi-tabs');
  tabs.setAttribute('role','tablist');
  tabs.setAttribute('aria-label','數據圖表');
  const filters = node('div','mi-filters');
  filters.setAttribute('role','group');
  filters.setAttribute('aria-label','按物種篩選');
  const orgSpace = node('div','mi-org');
  const content = node('div','mi-content');
  const statusPane = node('div','mi-pane-status');
  statusPane.hidden = true;
  const mapPane = node('div','mi-pane-map');
  mapPane.id = 'mi-panel-map';
  mapPane.setAttribute('role','tabpanel');
  mapPane.setAttribute('aria-labelledby','mi-tab-map');
  const chartPane = node('div','mi-pane-chart');
  chartPane.id = 'mi-panel-chart';
  chartPane.setAttribute('role','tabpanel');
  chartPane.hidden = true;
  content.append(statusPane, mapPane, chartPane);
  header.append(filters);
  screen.append(header,tabs,orgSpace,content);
  root.replaceChildren(screen);

  let current = 'map', species = '', organisation = '', centre = '', age = '', month = '', breed = '', request = 0;
  let archiveMode = false;
  let activeMap = null, activeMapKey = '';
  let scatterResize = null;
  let stopReveal;
  const introduced = new Set();
  const resources = new Map();
  const options = new Map();
  const speciesButtons = new Map();
  const researchTabs = new Set(['outliers','flow']);
  const flowFocus = {};
  const TAB_DEFS = [
    ['map','中心地圖','地圖',ICONS.pin],
    ['outliers','異常等待','等待',ICONS.clock],
    ['age','年齡分布','年齡',ICONS.bars],
    ['trend','領養趨勢','趨勢',ICONS.trend],
    ['flow','生命流向','流向',ICONS.flow],
  ];
  const tabOrder = TAB_DEFS.map(([id]) => id);

  function buildInsightsSkeleton() {
    const skel = node('div', 'mi-skeleton');
    skel.append(createPetLoader(species, '正在整理領養數據…'));
    skel.append(node('div', 'mi-skel-panel'));
    return skel;
  }

  function showTab(id) {
    if (current === id && !archiveMode) return;
    archiveMode = false;
    current = id;
    updateButtons();
    refresh();
    onRouteChange?.({tab: current, species});
  }
  for (const [id,label,short,icon] of TAB_DEFS) {
    const tab = iconPill(icon,short,'mi-tab',() => showTab(id));
    tab.id = `mi-tab-${id}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-label', label);
    tab.title = label;
    tab.setAttribute('aria-controls', id === 'map' ? 'mi-panel-map' : 'mi-panel-chart');
    tab.setAttribute('aria-selected', String(current === id));
    tab.setAttribute('tabindex', current === id ? '0' : '-1');
    options.set(id,tab);
    tabs.append(tab);
  }
  tabs.addEventListener('keydown', event => {
    const idx = tabOrder.indexOf(current);
    if (idx < 0) return;
    let nextIdx = -1;
    if (event.key === 'ArrowRight') nextIdx = (idx + 1) % tabOrder.length;
    else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + tabOrder.length) % tabOrder.length;
    else if (event.key === 'Home') nextIdx = 0;
    else if (event.key === 'End') nextIdx = tabOrder.length - 1;
    if (nextIdx < 0) return;
    event.preventDefault();
    const nextId = tabOrder[nextIdx];
    showTab(nextId);
    options.get(nextId)?.focus({ preventScroll: true });
  });

  for (const [id,label] of [['','全部'],['cat','貓咪'],['dog','狗狗']]) {
    const filter = iconPill(id ? ICONS[id] : ICONS.doublePaw, label, 'mi-filter', () => {
      if (species === id) return;
      species = id;
      centre = age = breed = '';
      clearActiveMap();
      updateButtons();
      refresh();
      onRouteChange?.({tab: current, species});
    });
    filter.setAttribute('aria-label', label);
    filter.title = label;
    filter.setAttribute('aria-pressed',String(species === id));
    speciesButtons.set(id,filter);
    filters.append(filter);
  }

  function updateButtons() {
    tabs.style.setProperty('--mi-position', `${tabOrder.indexOf(current) * 100}%`);
    orgSpace.hidden = current === 'trend';
    for (const [id,element] of options) {
      const selected = id === current;
      element.setAttribute('aria-selected', String(selected));
      element.setAttribute('tabindex', selected ? '0' : '-1');
    }
    if (current !== 'map') {
      chartPane.setAttribute('aria-labelledby', `mi-tab-${current}`);
    }
    for (const [id,element] of speciesButtons) element.setAttribute('aria-pressed',String(id === species));
  }

  function stat(label, value) {
    const entry = node('div','mi-stat');
    entry.append(node('strong','',format(value)),node('span','',label));
    return entry;
  }

  function clearActiveMap() {
    if (activeMap) {
      activeMap.destroy();
      activeMap = null;
      activeMapKey = '';
    }
    mapPane.replaceChildren();
  }

  function chooseOrganisation(value) {
    organisation = value;
    centre = age = breed = '';
    clearActiveMap();
    refresh();
  }

  function draw(data, previousBars) {
    scatterResize?.disconnect();
    scatterResize = null;
    statusPane.hidden = true;
    statusPane.replaceChildren();
    const organisations = data.organisations || [];
    const org = organisations.find(item => item.id === organisation);
    const message = current === 'trend' ? '' : coverageMessage(current, data, org, species);
    orgSpace.replaceChildren(organisationPicker(organisations, archiveMode ? 'archive' : current,
      organisation, chooseOrganisation));
    if (!message) {
      const toggle = button('mi-archive-toggle', archiveMode ? '返回圖表' : '全部檔案', () => {
        archiveMode = !archiveMode;
        refresh();
      });
      orgSpace.append(toggle);
    }
    if (archiveMode || message) {
      clearActiveMap();
      chartPane.replaceChildren();
      mapPane.hidden = current !== 'map';
      chartPane.hidden = !mapPane.hidden;
      const pane = mapPane.hidden ? chartPane : mapPane;
      if (message) {
        const notice = node('section', 'mi-panel mi-coverage');
        const title = {outliers:'等待圖', flow:'流向圖', map:'地圖', age:'年齡分布'}[current];
        notice.append(node('p', '', message), button('mi-coverage-reset', `查看全部機構的${title}`, () => {
          archiveMode = false;
          chooseOrganisation('');
        }));
        if (org?.record_count === 0 && species) {
          notice.append(button('mi-coverage-reset', '查看此機構全部物種', () => speciesButtons.get('').click()));
        }
        pane.append(notice);
      }
      if (org?.record_count !== 0) archiveList(pane, openProfile, api, species, organisation);
      return;
    }

    if (current === 'map') {
      chartPane.hidden = true;
      chartPane.replaceChildren();
      mapPane.hidden = false;
      const desiredKey = `${species}/${organisation}`;
      if (activeMap && activeMapKey === desiredKey) {
        requestAnimationFrame(() => activeMap?.resize?.());
        return;
      }
      clearActiveMap();
      const summary = node('div','mi-summary');
      const centres = data.centres || [];
      const mapped = centres.filter(c => finite(c.longitude) && finite(c.latitude));
      const locations = new Set(mapped.map(c => `${c.longitude},${c.latitude}`));
      summary.append(
        stat('已定位領養中心', mapped.length),
        stat('獨立地點（同址合併）', locations.size),
      );
      const sample = node('section','mi-samples');
      let map;
      const updateMapSample = () => {
        const group = map?.shared.get(centre);
        const active = data.centres?.find(item => item.id === centre);
        if (centre && (group || !active?.count)) {
          sample.hidden = true;
          sample.replaceChildren();
          return;
        }
        sample.hidden = false;
        const sampleFilters = {species, organisation_id:organisation};
        if (centre) sampleFilters.centre_id = centre;
        if (organisation && !data.total && !centre) {
          listingSample(sample, '收錄檔案', openProfile, api, {...sampleFilters, status:'all'});
        } else {
          listingSample(sample, active?.short_name || active?.name, openProfile, api, sampleFilters);
        }
      };
      const viewListings = () => {
        if (sample.hidden) return;
        sample.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'start' });
        sample.querySelector('h4')?.focus({preventScroll:true});
      };
      map = centreMap(data, centre, (id, changed) => {
        centre = id;
        if (changed) updateMapSample();
      }, api, species, viewListings);
      activeMap = map;
      activeMapKey = desiredKey;
      mapPane.append(map.block, summary);
      if (data.release_date && data.older_count) {
        mapPane.append(node('p', 'mi-note mi-map-edition',
          `${data.release_date} 版中，${format(data.older_count)} 則檔案沿用較早的官網紀錄。`));
      }
      mapPane.append(sample);
      updateMapSample();
      return;
    }

    mapPane.hidden = true;
    chartPane.hidden = false;
    chartPane.replaceChildren();

    if (researchTabs.has(current)) {
      const waiting = data.waiting || {}, flow = data.flow || {};
      if (current === 'outliers') {
        scatterResize = renderScatterChart(chartPane, waiting, openProfile, api, species);
      } else {
        const chart = flowChart(flow,waiting,breed,value => { breed = value; },openProfile, species, organisation, flowFocus);
        chartPane.append(chart.querySelector('.mi-flow-controls') ? withChartFullscreen(chart) : chart);
      }
      stopReveal = revealChart(chartPane.firstElementChild, chartPane.querySelector('.mi-scatter-wrap, .mi-flow'), introduced, current);
      return;
    }
    if (current === 'trend') {
      chartPane.append(trendChart(data,species,month,value => { month = value; }));
      stopReveal = revealChart(chartPane.firstElementChild, chartPane.querySelector('.mi-trend'), introduced, current);
      return;
    }
    const sample = node('section','mi-samples');
    const updateAgeSample = () => {
      const active = data.ages?.find(item => item.key === age);
      sample.hidden = false;
      const sampleFilters = {species, organisation_id:organisation};
      if (age) sampleFilters.age_key = age;
      const title = {young:'幼年毛孩', adult:'成年毛孩', senior:'高齡毛孩'}[age] || active?.label;
      listingSample(sample, title, openProfile, api, sampleFilters);
    };
    const chart = ageChart(data,age,id => { age = age === id ? '' : id; chart.update(age); updateAgeSample(); },previousBars);
    chartPane.append(chart.block, sample);
    stopReveal = revealChart(chart.block, chart.block.querySelector('.mi-age-list'), introduced, current);
    updateAgeSample();
  }

  function loadResource(path, organisationId, extra) {
    const key = `${path}/${species}/${organisationId}`;
    if (resources.has(key)) return resources.get(key);
    const first = path === '/api/dashboard' && !species && !organisationId && initialDashboard;
    if (first) initialDashboard = null;
    const resource = { value: undefined, pending: null };
    resource.pending = (first || api.get(path, {species, organisation_id:organisationId, ...extra}))
      .then(value => {
        resource.value = value;
        return value;
      }).catch(error => {
        resources.delete(key);
        throw error;
      });
    resources.set(key, resource);
    return resource;
  }

  async function refresh() {
    stopReveal?.();
    stopReveal = null;
    const bars = current === 'age' ? chartPane.querySelectorAll('.mi-age') : [];
    const previousBars = bars.length ? new Map([...bars].map(bar =>
      [bar.dataset.ageKey, bar.querySelector('.mi-age-track i').style.getPropertyValue('--mi-bar')])) : null;
    const token = ++request;
    const filterKey = `${species}/${organisation}`;
    if (activeMapKey && activeMapKey !== filterKey) {
      clearActiveMap();
    }
    try {
      const resource = researchTabs.has(current)
        ? loadResource('/api/research', organisation, {include_filters:true})
        : loadResource('/api/dashboard', current === 'trend' ? '' : organisation, {include_districts:false});
      if (resource.value !== undefined) {
        draw(resource.value, previousBars);
        return;
      }
      content.setAttribute('aria-busy','true');
      mapPane.hidden = true;
      chartPane.hidden = true;
      statusPane.hidden = false;
      statusPane.replaceChildren(buildInsightsSkeleton());
      const value = await resource.pending;
      if (token === request) draw(value, previousBars);
    } catch {
      if (token !== request) return;
      mapPane.hidden = true;
      chartPane.hidden = true;
      statusPane.hidden = false;
      const error = node('div','mi-load','暫時無法讀取領養資料。');
      error.append(button('mi-filter','重試',refresh));
      statusPane.replaceChildren(error);
    } finally {
      if (token === request) content.removeAttribute('aria-busy');
    }
  }
  function setRoute({tab = '', species: nextSpecies} = {}, initial = false) {
    const target = tab === 'waiting' ? 'outliers' : tab;
    const nextTab = options.has(target) ? target : current;
    const hasSpecies = speciesButtons.has(nextSpecies);
    // Dashboard shortcuts cover the whole catalogue unless they name a species.
    // Ordinary tab switches within the dashboard preserve the user's filters.
    const resetFilters = hasSpecies && (nextSpecies !== species || organisation || centre || age || breed || archiveMode);
    if (!initial && nextTab === current && !resetFilters) return;
    if (!initial) root.querySelector('.mi-fullscreen-dialog[open]')?.close();
    if (resetFilters) {
      if (nextSpecies !== species || organisation || centre) clearActiveMap();
      species = nextSpecies;
      organisation = centre = age = breed = '';
    }
    archiveMode = false;
    current = nextTab;
    updateButtons();
    refresh();
  }
  setRoute(initialRoute, true);
  return {
    setRoute,
    showMap() { setRoute({tab: 'map'}); },
    destroy() { request++; stopReveal?.(); scatterResize?.disconnect(); clearActiveMap(); resources.clear(); },
  };
}
