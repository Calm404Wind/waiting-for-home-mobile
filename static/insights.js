import { ASSET_VERSION, createPetLoader, el as node, ensureStylesheet, iconPill, makeButton, previewPhotoUrl } from './dom.js?v=41.0.1';
import { ICONS } from './icons.js?v=41.0.1';
import { elapsedLabel, elapsedSummary } from './wait-labels.js?v=41.0.1';
import { flowPathCounts, flowSnapshotDates } from './flow-paths.js?v=41.0.1';

const SVG = 'http://www.w3.org/2000/svg';
const numberFormat = new Intl.NumberFormat('zh-HK');

let googleMapsBundlePromise = null;
let mapsAuthFailed = false;
function loadGoogleMapsBundle(api) {
  if (!googleMapsBundlePromise) {
    googleMapsBundlePromise = (async () => {
      const cfg = await api.get('/api/maps-config');
      const key = typeof cfg?.apiKey === 'string' ? cfg.apiKey.trim() : '';
      if (!key || mapsAuthFailed) return null;
      if (!window.google?.maps?.importLibrary) {
        await new Promise((resolve, reject) => {
          const script = document.createElement('script');
          const query = new URLSearchParams({ key, v: 'weekly', language: 'zh-HK', region: 'HK',
            loading: 'async', callback: 'waitingForHomeMapsReady' });
          window.gm_authFailure = () => {
            mapsAuthFailed = true;
            window.dispatchEvent(new Event('adoption-maps-unavailable'));
            reject(new Error('Maps unavailable'));
          };
          window.waitingForHomeMapsReady = () => {
            delete window.waitingForHomeMapsReady;
            resolve();
          };
          script.async = true;
          script.onerror = () => {
            delete window.waitingForHomeMapsReady;
            script.remove();
            reject(new Error('Maps unavailable'));
          };
          script.src = 'https://maps.googleapis.com/maps/api/js?' + query;
          document.head.append(script);
        });
      }
      const [maps, markers, core] = await Promise.all(
        ['maps', 'marker', 'core'].map(name => window.google.maps.importLibrary(name)));
      return { Map: maps.Map, AdvancedMarkerElement: markers.AdvancedMarkerElement, LatLngBounds: core.LatLngBounds };
    })().catch(error => {
      googleMapsBundlePromise = null;
      throw error;
    });
  }
  return googleMapsBundlePromise;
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

const HK_CENTER = { lat: 22.345, lng: 114.155 };
const HK_MAX_BOUNDS = { south: 22.12, west: 113.78, north: 22.59, east: 114.48 };

function project(longitude, latitude) {
  return [12 + (longitude - 113.82) / .70 * 320, 10 + (22.58 - latitude) / .45 * 217];
}

function boundary(geometry) {
  if (!geometry) return '';
  if (geometry.type === 'GeometryCollection') return geometry.geometries.map(boundary).join(' ');
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
  return polygons.flatMap(polygon => polygon.map(ring => ring.map(([x, y], index) => {
    const [left, top] = project(x, y);
    return `${index ? 'L' : 'M'}${left.toFixed(2)},${top.toFixed(2)}`;
  }).join('') + 'Z')).join(' ');
}

function districtMap(points, onCentre) {
  const image = drawing('svg', {class:'mi-atlas', viewBox:'0 0 344 237', role:'group', 'aria-label':'香港領養中心地圖'});
  const terrain = drawing('g', {'aria-hidden':'true'});
  image.append(terrain);
  const markers = new Map();
  const maximum = Math.max(1, ...points.map(point => point.count));
  const projected = points.map(point => {
    const [centre] = point.entries;
    const [x, y] = project(centre.longitude, centre.latitude);
    return {point, x, y};
  }).sort((first, second) => second.point.count - first.point.count);
  for (const location of projected) {
    const {point, x, y} = location;
    const radius = point.count ? 8 + Math.sqrt(point.count / maximum) * 7 : 4.5;
    const count = point.count ? format(point.count) + ' 則待領養檔案' : '尚無可對應的檔案';
    const marker = drawing('g', {class:point.count ? 'mi-marker' : 'mi-marker mi-empty',
      transform:`translate(${x} ${y})`, tabindex:'0', role:'button', 'aria-pressed':'false',
      'aria-label':point.name + '，' + count});
    marker.append(drawing('title', {}, point.name + ' · ' + count),
      drawing('path', {d:scatterHitRegion(location, projected), fill:'transparent'}),
      drawing('circle', {r:radius, class:'mi-marker-bubble', 'pointer-events':'none'}));
    if (point.count) marker.append(drawing('text', {x:0,y:0}, format(point.count)));
    marker.addEventListener('click', () => onCentre(point.id));
    marker.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onCentre(point.id);
      }
    });
    image.append(marker);
    markers.set(point.id, marker);
  }
  return {image, markers, terrain};
}

function centreMap(data, selectedCentre, onCentre, api, species, viewListings, offerExample) {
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
  // An example is a real single-site centre. A shared coordinate represents
  // several centres and its combined count cannot select one of their cards.
  const example = !selectedCentre && offerExample
    ? points.filter(point => point.entries.length === 1 && point.count > 0)
      .reduce((best, point) => !best || point.count > best.count ? point : best, null)
    : null;
  const initialCentre = selectedCentre || example?.id || '';

  const head = node('div', 'mi-map-head');
  head.append(node('h3', '', '尋找小動物'));
  const resetMapBtn = button('mi-map-reset', '‹ 全港概覽', () => onCentre(''));
  resetMapBtn.hidden = true;
  resetMapBtn.setAttribute('aria-label', '清除中心篩選並返回全港視角');
  head.append(resetMapBtn);
  block.append(head);

  const stage = node('div', 'mi-map-stage');
  const canvas = node('div', 'mi-map-canvas');
  canvas.setAttribute('role', 'region');
  canvas.setAttribute('aria-label', '香港領養中心 Google Maps 互動地圖');
  let atlas;
  let terrainRequest;
  const loading = node('div', 'mi-map-canvas mi-map-loading', '正在載入街道地圖…');
  loading.setAttribute('role', 'status');
  stage.append(loading);
  block.append(stage);

  const choices = select('mi-select mi-centre-choice', '選擇公開領養中心',
    [['', '選擇領養中心'], ...[...shared].map(([id, point]) => [id, point.name]),
      ...centres.map(centre => [centre.id, centre.name + '（' + format(centre.count) + ' 則）'])], initialCentre, onCentre);
  if (centres.length) block.append(choices);
  const boundarySource = source('行政區邊界來源 ↗', data.districts_source_url);
  if (boundarySource) {
    boundarySource.hidden = true;
    block.append(boundarySource);
  }
  const notice = node('p', 'mi-map-hint');
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  block.append(notice);

  const card = node('div', 'mi-centre-card');
  card.hidden = true;
  card.setAttribute('aria-live', 'polite');
  block.append(card);

  const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let selected = initialCentre;
  let focusSelection = Boolean(selectedCentre);
  let gmap = null;
  let street = null;
  let fallbackStarted = false;
  let LatLngBoundsCtor = null;
  let destroyed = false;
  const pinButtons = new Map();
  const markerInstances = new Map();

  function fitAllPoints() {
    if (street) { street.fit(); return; }
    if (!gmap || !LatLngBoundsCtor) return;
    if (points.length >= 2) {
      const bounds = new LatLngBoundsCtor();
      for (const point of points) {
        const [c] = point.entries;
        bounds.extend({ lat: c.latitude, lng: c.longitude });
      }
      gmap.fitBounds(bounds, { top: 44, right: 32, bottom: 32, left: 32 });
      return;
    }
    gmap.setCenter(HK_CENTER);
    gmap.setZoom(10.6);
  }

  function focusSelectedPoint(id) {
    if (street) { street.focus(id); return; }
    if (!gmap || !id) return;
    const direct = points.find(p => p.id === id || p.entries.some(e => e.id === id));
    if (!direct) return;
    const [c] = direct.entries;
    const target = { lat: c.latitude, lng: c.longitude };
    const nextZoom = Math.max(gmap.getZoom() || 10.6, 13.2);
    if (typeof gmap.moveCamera === 'function') {
      gmap.moveCamera({ center: target, zoom: nextZoom });
    } else {
      gmap.setCenter(target);
      gmap.setZoom(nextZoom);
    }
  }

  function syncMarkersSelection(id) {
    street?.updateSelection(id);
    for (const [key, marker] of atlas?.markers || []) {
      const active = key === id || shared.get(key)?.entries.some(entry => entry.id === id);
      marker.setAttribute('aria-pressed', String(Boolean(active)));
    }
    for (const [key, pin] of pinButtons) {
      const active = key === id || shared.get(key)?.entries.some(entry => entry.id === id);
      pin.setAttribute('aria-pressed', String(Boolean(active)));
      const entry = markerInstances.get(key);
      if (entry) entry.marker.zIndex = active ? 2000 : entry.baseZ;
    }
  }

  function clearGoogle() {
    for (const { marker } of markerInstances.values()) marker.map = null;
    markerInstances.clear();
    pinButtons.clear();
    gmap = null;
  }
  function makePin(point, activate) {
    const countLabel = point.count ? `${format(point.count)} 則待領養檔案` : '暫無對應檔案';
    const pin = button(`mi-pin${point.count ? '' : ' is-empty'}`, '', activate);
    pin.setAttribute('aria-label', `${point.name}，${countLabel}`);
    pin.setAttribute('aria-pressed', 'false');
    const tag = node('span', 'mi-pin-tag', point.shortName);
    tag.setAttribute('aria-hidden', 'true');
    pin.append(tag, node('span', 'mi-pin-core', point.count ? format(point.count) : ''));
    return pin;
  }
  function showNotice(text) {
    notice.textContent = text;
    notice.hidden = !text;
  }
  function atlasNotice(message) {
    showNotice(message);
    notice.append(button('mi-map-retry', '重試街道圖', () => {
      fallbackStarted = false;
      useStreetMap();
    }));
  }
  function useAtlas() {
    if (destroyed) return;
    street?.destroy();
    street = null;
    atlas ??= districtMap(points, onCentre);
    stage.replaceChildren(atlas.image);
    syncMarkersSelection(selected);
    if (boundarySource) boundarySource.hidden = false;
    if (atlas.terrain.hasChildNodes()) {
      atlasNotice('街道圖暫時無法載入，現顯示行政區示意圖。');
      return;
    }
    atlasNotice('正在載入行政區邊界，可先點選中心。');
    if (terrainRequest) return;
    terrainRequest = api.get('/api/map-districts').then(geometry => {
      if (destroyed) return;
      if (!geometry?.features?.length) throw Error('Missing district boundaries');
      for (const district of geometry.features) {
        atlas.terrain.append(drawing('path', {d:boundary(district.geometry), class:'mi-terrain', 'fill-rule':'evenodd'}));
      }
      if (stage.contains(atlas.image)) atlasNotice('街道圖暫時無法載入，現顯示行政區示意圖。');
    }).catch(() => {
      if (destroyed || !stage.contains(atlas.image)) return;
      atlasNotice('行政區邊界暫時無法載入，仍可點選中心。');
      notice.append(button('mi-map-retry', '重試行政區邊界', useAtlas));
    }).finally(() => { terrainRequest = null; });
  }
  async function useStreetMap() {
    if (destroyed || fallbackStarted) return;
    fallbackStarted = true;
    clearGoogle();
    try {
      const [{createStreetMap}] = await Promise.all([
        import(`./street-map.js?v=${ASSET_VERSION}`),
        ensureStylesheet('/static/vendor/leaflet/leaflet.css', 'waiting-for-home-leaflet-css'),
      ]);
      if (destroyed) return;
      const streetCanvas = node('div', 'mi-map-canvas mi-street-canvas');
      streetCanvas.setAttribute('role', 'region');
      streetCanvas.setAttribute('aria-label', '香港領養中心互動街道地圖');
      stage.replaceChildren(streetCanvas);
      if (boundarySource) boundarySource.hidden = true;
      showNotice('');
      street = createStreetMap(streetCanvas, points, selected,
        point => makePin(point, () => onCentre(point.id)), useAtlas, showNotice);
      if (focusSelection) focusSelectedPoint(selected);
      else if (!example) fitAllPoints();
    } catch {
      useAtlas();
    }
  }
  window.addEventListener('adoption-maps-unavailable', useStreetMap);
  const fallbackTimer = setTimeout(useStreetMap, 10000);
  loadGoogleMapsBundle(api)
    .then(bundle => {
      if (destroyed || fallbackStarted) return;
      if (!bundle || mapsAuthFailed) return useStreetMap();
      const { Map: GoogleMap, AdvancedMarkerElement, LatLngBounds } = bundle;
      LatLngBoundsCtor = LatLngBounds;
      stage.replaceChildren(canvas);
      if (boundarySource) boundarySource.hidden = true;

      gmap = new GoogleMap(canvas, {
        center: HK_CENTER,
        zoom: 10.6,
        mapId: 'DEMO_MAP_ID',
        mapTypeId: 'roadmap',
        mapTypeControl: true,
        cameraControl: false,
        zoomControl: true,
        streetViewControl: true,
        fullscreenControl: true,
        gestureHandling: 'greedy',
        clickableIcons: false,
        restriction: {
          latLngBounds: HK_MAX_BOUNDS,
          strictBounds: false,
        },
      });

      for (const point of [...points].sort((a, b) => a.count - b.count)) {
        const [centre] = point.entries;
        const countLabel = point.count ? `${format(point.count)} 則待領養檔案` : '暫無對應檔案';
        const baseZ = point.count ? 100 + point.count : 10;

        let lastActivateAt = 0;
        const activate = event => {
          event?.stopPropagation?.();
          const now = Date.now();
          if (now - lastActivateAt < 150) return;
          lastActivateAt = now;
          onCentre(point.id);
        };

        const pin = makePin(point, activate);

        const marker = new AdvancedMarkerElement({
          map: gmap,
          position: { lat: centre.latitude, lng: centre.longitude },
          title: `${point.name}，${countLabel}`,
          zIndex: baseZ,
        });
        marker.append(pin);
        marker.addEventListener('click', activate);

        pinButtons.set(point.id, pin);
        markerInstances.set(point.id, { marker, baseZ });
      }

      syncMarkersSelection(selected);
      if (focusSelection) focusSelectedPoint(selected);
      else if (!example) fitAllPoints();
    })
    .catch(useStreetMap)
    .finally(() => clearTimeout(fallbackTimer));

  function showCentre(id) {
    const centre = centres.find(item => item.id === id);
    const group = shared.get(id);
    if (card.dataset.centre === id) return;
    card.dataset.centre = id;
    card.replaceChildren();
    if (group) {
      card.hidden = false;
      const top = node('div', 'mi-centre-card-top');
      top.append(node('h4', '', group.shortName || group.name), button('mi-centre-clear', '收起', () => onCentre('')));
      card.append(top);
      const first = group.entries[0];
      const metaParts = [first?.district, first?.address].filter(Boolean).join(' · ');
      if (metaParts) card.append(node('p', '', metaParts));
      const sublist = node('div', 'mi-centre-sublist');
      for (const entry of group.entries) {
        sublist.append(button('mi-centre-subbtn', `${entry.short_name || entry.name}（${format(entry.count)} 則）`, () => onCentre(entry.id)));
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
    top.append(node('h4', '', centre.short_name || centre.name), button('mi-centre-clear', '收起', () => onCentre('')));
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

  function update(id, { animate = true } = {}) {
    const changed = selected !== id;
    selected = id;
    choices.value = id;
    stage.classList.toggle('has-selection', Boolean(id));
    resetMapBtn.hidden = !id;
    syncMarkersSelection(id);
    showCentre(id);
    if (changed) {
      focusSelection = Boolean(id);
      if (id) {
        focusSelectedPoint(id);
        if (animate && !card.hidden) {
          requestAnimationFrame(() => {
            card.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
          });
        }
      } else {
        fitAllPoints();
      }
    }
  }

  function destroy() {
    destroyed = true;
    clearTimeout(fallbackTimer);
    window.removeEventListener('adoption-maps-unavailable', useStreetMap);
    street?.destroy();
    clearGoogle();
  }

  function resize() {
    street?.resize?.();
    if (gmap) window.google?.maps?.event?.trigger?.(gmap, 'resize');
  }

  update(initialCentre, { animate: false });
  return { block, initialCentre, update, shared, resize, destroy };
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

function ageChart(data, selectedAge, onAge) {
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
  for (const age of ages) {
    const bar = button('mi-age','',() => onAge(age.key));
    bar.dataset.ageKey = age.key;
    bar.setAttribute('aria-pressed',String(age.key === selectedAge));
    const percent = totalCount ? Math.round(age.count * 100 / totalCount) : 0;
    const countLabel = `${format(age.count)} ${age.key === 'group' ? '則' : '隻'}（${percent}%）`;
    bar.setAttribute('aria-label', `${age.label}，${countLabel}`);
    const row = node('span','mi-age-row');
    row.append(node('span','',age.label),node('strong','',countLabel));
    const track = node('span','mi-age-track');
    track.setAttribute('aria-hidden','true');
    const fill = node('i');
    fill.style.setProperty('--mi-bar',`${Math.max(0, age.count || 0) * 100 / maximum}%`);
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
  block.append(rows, node('p', 'mi-ps-note', `P.S. 總共 ${format(totalCount)} 隻待領養動物；${format(unknown)} 則年齡未明或跨組`));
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

function openStorySheet(item, openProfile, api) {
  const sheet = node('dialog', 'mi-story-sheet');
  sheet.setAttribute('aria-label', `查看牠的故事：${item.name || '動物'}`);
  const handle = node('div', 'mi-story-handle');
  handle.setAttribute('aria-hidden', 'true');
  const header = node('header');
  const closeBtn = button('mi-story-close', '關閉', () => sheet.close());
  closeBtn.setAttribute('aria-label', '關閉故事面板');
  header.append(node('h3', '', '查看牠的故事'), closeBtn);

  const card = node('article', 'mi-story-card');
  const name = item.name || '動物個案';
  const image = imageAsset(item.photo_url, name);
  if (image) card.append(image);

  const head = node('div', 'mi-story-head');
  head.append(node('h4', '', name));
  const speciesWord = item.species === 'cat' ? '貓' : item.species === 'dog' ? '狗' : '';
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
    card.append(button('mi-story-action', '查看完整檔案', () => {
      sheet.close();
      openProfile(item.id);
    }));
  }

  sheet.append(handle, header, card);
  sheet.addEventListener('click', event => {
    if (event.target === sheet) sheet.close();
  });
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
  const kicker = node('h4', 'mi-wait-kicker', '在數據背後，牠們仍在等待一個家');
  const counter = node('span', 'mi-wait-count');
  let lastOutlierId = outliers[0]?.id;
  const back = button('mi-wait-back', `返回等最久前 ${outliers.length} 名`, () => {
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
    title.append(node('strong', '', name), node('span', 'mi-wait-pill', `已等 ${elapsedLabel(item)}`));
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

function scatterChart(waiting, openProfile, api, currentSpecies) {
  const points = (waiting.points || []).filter(
    item => item.id && supportedDuration(item.wait_days) && ['young', 'adult', 'senior'].includes(item.age_band),
  );
  const rawMax = points.reduce((max, item) => Math.max(max, item.wait_days), 0);
  const block = panel(rawMax >= 1000 ? '哪些動物等待了超過1000天？' : '哪些動物等待了最久？');
  if (!points.length) {
    const notice = node('div', 'mi-callout');
    notice.append(
      node('h4', '', '這個篩選暫無可繪圖的檔案'),
      node('p', '', '散點圖需要可核對的起算時間及年齡組別。可切換物種或機構查看其他檔案。'),
    );
    block.append(notice);
    return block;
  }

  const outliers = points.filter(item => item.is_outlier);
  const marks = new Map();
  const width = 344;
  const height = 304;
  const top = 18;
  const bottom = 262;
  const left = 58;
  const right = 334;
  const plotW = right - left;
  const laneW = plotW / AGE_BAND_COLUMNS.length;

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

  // Horizontal gridlines & Y-axis ticks
  const tickCount = Math.round(maxDays / step);
  for (let i = 0; i <= tickCount; i++) {
    const val = i * step;
    const y = yScale(val);
    const tick = drawing('text', {x: left - 6, y: y + (val ? -1 : 4), 'text-anchor': 'end'}, format(val));
    if (val) {
      const years = val / 365.25;
      const elapsed = years >= 3 ? `${Math.floor(years)}年+` : years >= 1 ? `約${Math.round(years)}年` : `約${Math.round(val / 30.44)}月`;
      tick.append(drawing('tspan', {x: left - 6, dy: 13.5}, `(${elapsed})`));
    }
    graph.append(
      drawing('line', {
        x1: left,
        x2: right,
        y1: y,
        y2: y,
        class: i === 0 ? 'mi-scatter-axis' : 'mi-scatter-grid',
      }),
      tick,
    );
  }
  graph.append(drawing('line', { x1: left, x2: left, y1: top, y2: bottom, class: 'mi-scatter-axis' }));

  const sortedDays = points.map(item => item.wait_days).sort((a, b) => a - b);
  const middle = Math.floor(sortedDays.length / 2);
  const median = sortedDays.length % 2 ? sortedDays[middle] : (sortedDays[middle - 1] + sortedDays[middle]) / 2;
  graph.append(
    drawing('line', {x1: left, x2: right, y1: yScale(median), y2: yScale(median), class: 'mi-scatter-median'}),
    drawing('line', {x1: left, x2: left + 18, y1: 12, y2: 12, class: 'mi-scatter-median'}),
    drawing('text', {x: left + 22, y: 16, class: 'mi-scatter-median-label'}, `中位數 ${format(median)} 天`),
  );

  // X-axis age band labels
  for (const [idx, col] of AGE_BAND_COLUMNS.entries()) {
    const cx = left + laneW * (idx + 0.5);
    graph.append(
      drawing('text', { x: cx, y: bottom + 17, 'text-anchor': 'middle', class: 'mi-scatter-xlabel' }, col.label),
      drawing('text', { x: cx, y: bottom + 31, 'text-anchor': 'middle', class: 'mi-scatter-xsub' }, col.sub),
    );
  }

  let pinned = null;
  function showTip(entry) {
    const { item, x, y } = entry;
    tooltip.textContent = `${item.name} · ${elapsedLabel(item)}`;
    const pctX = Math.max(18, Math.min(82, (x / width) * 100));
    const pctY = (y / height) * 100;
    tooltip.style.left = `${pctX}%`;
    tooltip.style.top = `${pctY}%`;
    tooltip.hidden = false;
  }
  function hideTip(force = false) {
    if (force) pinned = null;
    if (pinned) showTip(pinned);
    else tooltip.hidden = true;
  }

  function highlight(entry, {scroll = null, showTooltip = false} = {}) {
    for (const [id, mark] of marks) {
      const selected = id === entry.item.id;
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
    const scroll = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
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

    mark.append(drawing('path', {d: scatterHitRegion(entry, positioned), fill: 'transparent'}));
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

  // Mobile browsers can move a touch-generated click to the centre of a
  // neighbouring button. The pointer's original contact coordinates stay exact.
  let touchHit;
  graph.addEventListener('pointerdown', () => { touchHit = undefined; });
  graph.addEventListener('pointerup', event => {
    if (event.isPrimary && event.pointerType === 'touch') {
      touchHit = document.elementFromPoint(event.clientX, event.clientY)?.closest('.mi-scatter-dot') || null;
    }
  });
  graph.addEventListener('click', event => {
    const mark = event.detail && touchHit !== undefined ? touchHit : event.target.closest('.mi-scatter-dot');
    touchHit = undefined;
    const entry = entriesByMark.get(mark);
    if (!entry) return hideTip(true);
    mark.focus({preventScroll: true});
    activate(entry);
  });
  wrap.append(graph, tooltip);
  const byId = new Map(positioned.map(entry => [entry.item.id, entry]));
  const selectCard = (id, scroll = null) => highlight(byId.get(id), {scroll});
  const showcase = waitShowcase(outliers, currentSpecies, selectCard, item => {
    hideTip(true);
    selectCard(item.id);
    openStorySheet(item, openProfile, api);
  });
  const legend = node('p', 'mi-scatter-legend', outliers.length
    ? `紅點頭像＝等最久前 ${outliers.length} 名 · 輕點圖中任一圓點認識牠`
    : '輕點圖中任一圓點認識牠');
  block.append(legend, wrap, showcase.section);
  selectCard((outliers[0] || points[0]).id);
  return block;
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
  const timelineText = events.length >= 2
    ? `${events[0].date.slice(5)} 待領養 → ${events.at(-1).date.slice(5)} 已領養`
    : '已由兩次官網快照核對';
  copy.append(
    node('span', 'mi-case-badge', '已領養個案'),
    node('strong', '', story.name || '動物個案'),
    node('small', '', timelineText),
  );
  card.append(copy, node('span', 'mi-case-cta', '查看檔案'));
  return card;
}

function flowChart(flow, waiting, priorBreed, onBreed, openProfile, species, organisation) {
  const block = panel('一個月後，牠們去了哪裡？');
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
  const choices = [['', '全部品種'], ...(flow.breed_options || []).filter(item => item.id && item.label).map(item => [item.id, item.label])];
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
    const sub = [flow.observed_range, trial ? `${format(trial)} 隻現列為申請中／試領養` : ''].filter(Boolean);
    summary.replaceChildren(takeawayBanner('',
      `兩次觀察可比對 ${format(visibleCount)} 隻毛孩（刊登檔案），其中 ${format(laterCount('adopted'))} 隻現列為已領養`, sub.join(' · ')));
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
    let selected = levels[1].find(item => item.id === 'breed:mixed') || levels[1][0] || null;
    let preview = null;
    const nodes = new Map(), ribbons = new Map();

    function describe(route) {
      const names = route.ids.map(id => '「' + flowShortLabel(rawNodes.get(id).label) + '」');
      const journey = names.length === 3 ? `由${names[0]}經${names[1]}到${names[2]}` : `由${names[0]}到${names[1]}`;
      return `${journey}：共 ${format(route.value)} 隻毛孩`;
    }

    function choose(item) {
      selected = selected === item ? null : item;
      preview = null;
      update();
    }

    function update() {
      const active = preview || selected;
      for (const [route, {path, hit}] of ribbons) {
        const related = active === route || route.ids.includes(active?.id);
        path.setAttribute('opacity', active ? (related ? '.85' : '.13') : '.52');
        path.classList.toggle('is-selected', selected === route);
        hit.setAttribute('aria-pressed', String(selected === route));
      }
      for (const [item, control] of nodes) {
        control.setAttribute('aria-pressed', String(selected === item));
        control.classList.toggle('is-on-path', active === item || Boolean(active?.ids?.includes(item.id)));
      }
      detail.hidden = !active;
      reset.hidden = !selected;
      reading.textContent = !active ? '' : active.ids ? describe(active)
        : `${flowShortLabel(active.label)}：${format(active.amount)} 隻毛孩。已標示經過這個節點的流向。`;
    }

    function hover(control, item) {
      control.addEventListener('pointerenter', event => {
        if (event.pointerType === 'mouse') { preview = item; update(); }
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
    const hitLayer = drawing('g', {}), ribbonLayer = drawing('g', {});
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
      const control = drawing('g', {class: 'mi-flow-node', role: 'button', tabindex: 0, 'data-node': item.id,
        'aria-label': `${stages[item.column]}，${item.label}，${format(item.amount)} 隻毛孩`});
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
    for (const text of [...(complete ? ['起點', '品種', '現況'] : ['由', '到']), '隻數']) {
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
  const block = panel('這個月，有多少毛孩找到了家？','每一根上揚的曲線，都是一個溫暖的家');
  const rows = (data.timeline || []).map(row => ({...row,index:monthIndex(row.period)})).filter(row => row.index !== null).sort((a,b) => a.index - b.index);
  const series = [{key:'cat',label:'貓',word:'貓貓',color:'#ab482c'},{key:'dog',label:'狗',word:'狗狗',color:'#3c7767'}].filter(item => !species || item.key === species);
  const values = rows.flatMap(row => series.map(item => row[item.key])).filter(finite);
  if (!values.length) {
    block.append(node('p','','這個物種暫無可顯示的月度資料。'));
    return block;
  }
  const latestRow = rows.at(-1);
  const rowSum = row => series.reduce((sum, item) => sum + row[item.key], 0);
  const completeRows = rows.filter(row => series.every(item => finite(row[item.key])));
  const peakRow = completeRows.reduce((best, row) => !best || rowSum(row) >= rowSum(best) ? row : best, null);
  const highlight = node('div');
  highlight.setAttribute('aria-live','polite');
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
  const legend = node('div','mi-legend');
  for (const item of series) {
    const key = node('span');
    const chip = node('i');
    chip.style.backgroundColor = item.color;
    key.append(chip,document.createTextNode(item.label));
    legend.append(key);
    const steps = [];
    let previous = null;
    for (const row of rows) {
      const value = row[item.key];
      if (!finite(value)) { previous = null; continue; }
      const x = horizontal(row.index), y = vertical(value);
      steps.push(`${previous !== null && row.index === previous + 1 ? 'L' : 'M'}${x},${y}`);
      graph.append(drawing('circle',{cx:x,cy:y,r:3.5,fill:item.color}));
      previous = row.index;
    }
    graph.append(drawing('path',{d:steps.join(' '),stroke:item.color,class:'mi-series'}));
  }
  const marker = drawing('g',{'aria-hidden':'true'});
  graph.append(marker);
  plot.append(graph);
  const controls = node('div','mi-month-controls');
  let selectedRow = null;
  const month = select('mi-select','切換月份',rows.map(row => [row.period,monthLabel(row.period)]),lastMonth,value => choose(rows.find(row => row.period === value)));
  month.id = 'mi-trend-month';
  const previous = button('mi-month-step', '◀', () => choose(rows[month.selectedIndex - 1]));
  const next = button('mi-month-step', '▶', () => choose(rows[month.selectedIndex + 1]));
  previous.setAttribute('aria-label', '上一月');
  next.setAttribute('aria-label', '下一月');
  controls.append(previous, month, next);

  function choose(row) {
    if (!row || selectedRow === row) return;
    selectedRow = row;
    onMonth(row.period);
    month.value = row.period;
    previous.disabled = row === rows[0];
    next.disabled = row === latestRow;
    const recorded = series.filter(item => finite(row[item.key]));
    const counts = recorded.map(item => `${format(row[item.key])}隻${item.word}`).join(' 和 ');
    const ym = monthLabel(row.period);
    let lead = counts ? `${ym}，有 ${counts} 成功等到了家！` : `${ym}暫無所選物種的月報數字。`;
    let sub = '';
    if (recorded.length === series.length) {
      if (row.period === peakRow.period) {
        lead += row.period === latestRow.period ? '這是今年以來的最高峰。' : '這是期內的最高峰。';
      } else {
        lead += `期內最高峰為 ${monthLabel(peakRow.period)}。`;
      }
      sub = `（共 ${format(rowSum(row))} 隻毛孩開啟了新生活）`;
    } else if (recorded.length) {
      sub = series.filter(item => !finite(row[item.key])).map(item => `${item.label}的領養數字未記錄`).join('、');
    }
    highlight.replaceChildren(takeawayBanner('幸福捷報', lead, sub, ICONS.paw));
    const x = horizontal(row.index);
    marker.replaceChildren(drawing('line',{x1:x,x2:x,y1:top,y2:bottom,class:'mi-active-line'}));
    for (const item of series) {
      if (finite(row[item.key])) marker.append(drawing('circle',{cx:x,cy:vertical(row[item.key]),r:6,fill:item.color,stroke:'#fff9f1','stroke-width':1.5}));
    }
    controls.querySelector('a')?.remove();
    const reference = source('月報來源 ↗',row.source_url || data.timeline_source_url);
    if (reference) controls.append(reference);
  }
  function chooseAt(clientX) {
    const box = graph.getBoundingClientRect();
    if (!box.width) return;
    const x = (clientX - box.left) / box.width * graph.viewBox.baseVal.width;
    const closest = rows.reduce((best,row) => Math.abs(horizontal(row.index) - x) < Math.abs(horizontal(best.index) - x) ? row : best);
    choose(closest);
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
    gesture = null;
  });
  graph.addEventListener('lostpointercapture', event => {
    if (gesture?.id === event.pointerId) gesture = null;
  });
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
  block.append(legend,plot,controls,details);
  return block;
}

function listingSample(root, scope, openProfile, api, filters) {
  const title = scope || '待領養動物';
  const heading = node('h4', '', title);
  heading.tabIndex = -1;
  const list = node('div', 'mi-sample-list');
  const note = node('p', 'mi-note');
  note.setAttribute('role', 'status');
  const more = button('mi-filter', '顯示更多檔案', load);
  let page = 0;
  root.replaceChildren(heading, list, note, more);
  async function load() {
    more.disabled = true;
    more.hidden = !page;
    note.hidden = false;
    note.textContent = '正在讀取檔案…';
    try {
      const result = await api.get('/api/listings', {...filters, page:page + 1, page_size:12});
      if (!root.contains(list) || !root.isConnected) return;
      let firstNewRow;
      for (const item of result.items) {
        const row = button('mi-profile', '', () => openProfile(item.id));
        const copy = node('div');
        const speciesTag = item.species === 'cat' ? '貓' : item.species === 'dog' ? '狗' : '';
        copy.append(node('strong', '', item.name || '未命名'), node('small', '', [speciesTag, item.age_label].filter(Boolean).join(' · ')));
        const arrow = node('span', '', '›');
        arrow.setAttribute('aria-hidden', 'true');
        row.append(copy, arrow);
        list.append(row);
        firstNewRow ??= row;
      }
      if (page && firstNewRow) firstNewRow.focus();
      page++;
      heading.textContent = result.total > 0 ? `${title}（${format(result.total)}）` : title;
      note.hidden = result.total > 0;
      note.textContent = note.hidden ? '' : '這個篩選暫無符合的檔案。';
      more.textContent = '顯示更多檔案';
      more.hidden = !result.items.length || list.childElementCount >= result.total;
    } catch {
      if (!root.contains(list) || !root.isConnected) return;
      note.textContent = '暫時未能讀取這一頁檔案。';
      more.textContent = '重新載入檔案';
      more.hidden = false;
    } finally {
      more.disabled = false;
    }
  }
  load();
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
  const trendSource = node('p', 'mi-trend-source', '統計口徑：香港拯救貓狗協會公開月報');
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
  screen.append(header,tabs,orgSpace,trendSource,content);
  root.replaceChildren(screen);

  let current = 'map', species = '', organisation = '', centre = '', age = '', month = '', breed = '', request = 0;
  let activeMap = null, activeMapKey = '';
  let mapExampleDismissed = false;
  const resources = new Map();
  const options = new Map();
  const speciesButtons = new Map();
  const researchTabs = new Set(['outliers','flow']);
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
    if (current === id) return;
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
      centre = ''; age = '';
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
    orgSpace.hidden = current === 'trend';
    trendSource.hidden = current !== 'trend';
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

  function draw(data) {
    orgSpace.replaceChildren(select('mi-select','按機構篩選',
      [['','全部機構'],...(data.organisations || []).map(item => [item.id,item.name])],organisation,value => {
        organisation = value;
        centre = ''; age = '';
        clearActiveMap();
        refresh();
      }));
    statusPane.hidden = true;
    statusPane.replaceChildren();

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
      const showEmptyCentres = organisation && data.total === 0;
      const centreCount = species
        ? centres.filter(c => finite(c.longitude) && finite(c.latitude) && (c.count > 0 || showEmptyCentres)).length
        : data.map_coverage?.mapped_centres ?? centres.length;
      summary.append(
        stat('待領養動物', data.total),
        stat('目前共有收容所', centreCount),
      );
      const sample = node('section','mi-samples');
      let map;
      const updateMapSample = () => {
        if (!centre) {
          sample.hidden = true;
          sample.replaceChildren();
          return;
        }
        const group = map?.shared.get(centre);
        const active = data.centres?.find(item => item.id === centre);
        if (group || !active?.count) {
          sample.hidden = true;
          sample.replaceChildren();
          return;
        }
        sample.hidden = false;
        const sampleFilters = {species, organisation_id:organisation, centre_id:centre};
        listingSample(sample, active.short_name || active.name, openProfile, api, sampleFilters);
      };
      const viewListings = () => {
        if (sample.hidden) return;
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        sample.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
        sample.querySelector('h4')?.focus({preventScroll:true});
      };
      map = centreMap(data, centre, id => {
        centre = centre === id ? '' : id;
        mapExampleDismissed = !centre;
        map.update(centre);
        updateMapSample();
      }, api, species, viewListings, !mapExampleDismissed);
      centre = map.initialCentre;
      activeMap = map;
      activeMapKey = desiredKey;
      mapPane.append(map.block, summary, sample);
      updateMapSample();
      return;
    }

    mapPane.hidden = true;
    chartPane.hidden = false;
    chartPane.replaceChildren();

    if (researchTabs.has(current)) {
      const waiting = data.waiting || {}, flow = data.flow || {};
      const chart = current === 'outliers'
        ? scatterChart(waiting, openProfile, api, species)
        : flowChart(flow,waiting,breed,value => { breed = value; },openProfile, species, organisation);
      chartPane.append(chart.querySelector('.mi-scatter-wrap, .mi-flow-controls') ? withChartFullscreen(chart) : chart);
      return;
    }
    if (current === 'trend') {
      chartPane.append(trendChart(data,species,month,value => { month = value; }));
      return;
    }
    const sample = node('section','mi-samples');
    const updateAgeSample = () => {
      const active = data.ages?.find(item => item.key === age);
      sample.hidden = false;
      const sampleFilters = {species, organisation_id:organisation};
      if (age) sampleFilters.age_key = age;
      listingSample(sample, active?.label, openProfile, api, sampleFilters);
    };
    const chart = ageChart(data,age,id => { age = age === id ? '' : id; chart.update(age); updateAgeSample(); });
    chartPane.append(chart.block, sample);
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
        draw(resource.value);
        return;
      }
      content.setAttribute('aria-busy','true');
      mapPane.hidden = true;
      chartPane.hidden = true;
      statusPane.hidden = false;
      statusPane.replaceChildren(buildInsightsSkeleton());
      const value = await resource.pending;
      if (token === request) draw(value);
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
    const resetFilters = hasSpecies && (nextSpecies !== species || organisation || centre || age || breed);
    if (!initial && nextTab === current && !resetFilters) return;
    if (resetFilters) {
      if (nextSpecies !== species || organisation || centre) clearActiveMap();
      species = nextSpecies;
      organisation = centre = age = breed = '';
    }
    current = nextTab;
    updateButtons();
    refresh();
  }
  setRoute(initialRoute, true);
  return {
    setRoute,
    showMap() { setRoute({tab: 'map'}); },
    destroy() { request++; clearActiveMap(); resources.clear(); },
  };
}
