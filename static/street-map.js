import './vendor/leaflet/leaflet.js';
import { districtLabels, districtName, placeDistrictLabels } from './map-geography.js?v=43.2&rev=1';
import { regionOf } from './map-regions.js?v=43.2&rev=1';
import { hongKongLand } from './hk-land.js?v=43.2&rev=1';

const HONG_KONG = [[22.14, 113.82], [22.57, 114.46]];
const boundaryStyle = {
  color: 'rgba(138, 102, 76, 0.28)', weight: 1.1,
  fillColor: '#f5e8d6', fillOpacity: .12, interactive: false,
};

function cartoLayer(L, key) {
  const pending = new WeakMap();
  const referenceRequest = new AbortController();
  let reference;
  async function accessNoticeReference() {
    // A dense City of London tile cannot be a legitimate match for any Hong
    // Kong tile, even if the provider starts serving maps without a key again.
    const density = L.Browser.retina ? '@2x' : '';
    const url = 'https://a.basemaps.cartocdn.com/light_nolabels/15/16375/10895' + density + '.png';
    const response = await fetch(url, {signal: referenceRequest.signal, referrerPolicy: 'strict-origin-when-cross-origin'});
    const tag = response.headers.get('ETag');
    if (!response.ok || (tag && !/^"wm-/.test(tag))) return null;
    return new Uint8Array(await response.arrayBuffer());
  }
  async function isAccessNotice(response, blob) {
    const tag = response.headers.get('ETag');
    if (tag) return /^"wm-/.test(tag);
    // Providers can return their access notice as HTTP 200. When CORS hides
    // the ETag, compare the current provider response, once per map instance.
    reference ??= accessNoticeReference().catch(() => null);
    const sample = await reference;
    if (!sample || sample.byteLength !== blob.size) return false;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return bytes.every((value, i) => value === sample[i]);
  }
  const Tiles = L.TileLayer.extend({
    createTile(coords, done) {
      const tile = document.createElement('img');
      tile.alt = '';
      const request = new AbortController();
      pending.set(tile, request);
      (async () => {
        const response = await fetch(this.getTileUrl(coords), {signal: request.signal, referrerPolicy: 'strict-origin-when-cross-origin'});
        if (!response.ok) throw new Error('Basemap unavailable');
        const blob = await response.blob();
        if (await isAccessNotice(response, blob)) throw new Error('Basemap requires a valid key');
        if (request.signal.aborted) return;
        const url = URL.createObjectURL(blob);
        try {
          tile.src = url;
          await tile.decode();
          if (!request.signal.aborted) done(null, tile);
        } finally {
          URL.revokeObjectURL(url);
        }
      })().catch(error => { if (!request.signal.aborted) done(error, tile); });
      return tile;
    },
  });
  const layer = new Tiles('https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png?key=' + encodeURIComponent(key), {
    subdomains: 'abcd', maxZoom: 19, referrerPolicy: 'strict-origin-when-cross-origin',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>',
  });
  layer.on('tileunload tileabort', e => pending.get(e.tile)?.abort());
  layer.on('remove', () => referenceRequest.abort());
  return layer;
}

export function createStreetMap(canvas, points, selected, makePin, onUnavailable, onCentre) {
  const L = window.L;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const map = L.map(canvas, {
    center: [22.345, 114.155], zoom: 10, minZoom: 9, maxZoom: 19,
    maxBounds: [[21.99, 113.64], [22.72, 114.62]], maxBoundsViscosity: .9,
    zoomControl: false, zoomSnap: .25, zoomAnimation: !reduced.matches, fadeAnimation: !reduced.matches,
  });
  map.attributionControl.setPrefix(false);
  L.control.zoom({position: 'bottomright', zoomInTitle: '放大地圖', zoomOutTitle: '縮小地圖'}).addTo(map);
  const key = document.querySelector('meta[name="carto-basemaps-key"]')?.content.trim();
  const streets = key ? cartoLayer(L, key) : null;
  canvas.dataset.basemap = streets ? 'carto' : 'local';
  if (!streets) {
    const pane = map.createPane('coastline');
    pane.style.zIndex = '350';
    pane.style.pointerEvents = 'none';
    L.geoJSON(hongKongLand, {
      pane: 'coastline', interactive: false, attribution: '&copy; <a href="https://www.landsd.gov.hk/" target="_blank" rel="noopener">香港特區政府地政總署</a>',
      style: {className:'mi-hk-coastline', color:'#b5bba8', weight:1, fillColor:'#f7efde', fillOpacity:1},
    }).addTo(map);
  }

  let disposed = false;
  let region = '全港';
  let pendingView = null;
  let flying = false;
  function stopFlight() {
    if (!flying) return;
    flying = false;
    // Leaflet stop() can animate a final zoom-snap. Settle synchronously so
    // the pin under the new contact stays still for hit testing and drag.
    map.setView(map.getCenter(), map.getZoom(), {animate:false, reset:true});
  }
  map.on('moveend', () => { flying = false; });
  for (const type of ['pointerdown','wheel','keydown']) {
    canvas.addEventListener(type, stopFlight, {capture:true, passive:true});
  }
  reduced.addEventListener('change', stopFlight);
  const stage = canvas.parentElement;
  const dialog = document.createElement('dialog');
  dialog.className = 'mi-fullscreen-dialog';
  dialog.setAttribute('aria-label', '全螢幕領養中心地圖');
  stage.append(dialog);
  const expand = L.control({position: 'topleft'});
  const expandButton = document.createElement('button');
  expandButton.type = 'button';
  expandButton.className = 'mi-map-expand';
  expandButton.textContent = '全螢幕';
  expandButton.setAttribute('aria-haspopup', 'dialog');
  expand.onAdd = () => expandButton;
  expand.addTo(map);
  L.DomEvent.disableClickPropagation(expandButton);
  expandButton.addEventListener('click', () => {
    if (dialog.open) { dialog.close(); return; }
    dialog.append(canvas);
    expandButton.textContent = '退出全螢幕';
    dialog.showModal();
    map.invalidateSize();
    expandButton.focus({preventScroll: true});
  });
  dialog.addEventListener('close', () => {
    if (disposed) return;
    stage.prepend(canvas);
    expandButton.textContent = '全螢幕';
    map.invalidateSize();
  });

  // Leaflet's load event also fires for HTTP errors. Switch only when every
  // visible tile at the active zoom has finished and none decoded successfully.
  const tileZoom = new WeakMap();
  streets?.on('tileloadstart', e => tileZoom.set(e.tile, e.coords.z));
  function checkTiles() {
    if (!streets || disposed || streets.isLoading() || !canvas.clientWidth || !canvas.clientHeight) return;
    const view = canvas.getBoundingClientRect(), z = Math.round(map.getZoom());
    const visible = [...streets.getContainer().querySelectorAll('img')].filter(tile => {
      if (tileZoom.get(tile) !== z) return false;
      const r = tile.getBoundingClientRect();
      return r.right > view.left && r.left < view.right && r.bottom > view.top && r.top < view.bottom;
    });
    if (visible.length && visible.every(tile => tile.complete && !tile.naturalWidth)) onUnavailable();
  }
  streets?.on('load', () => queueMicrotask(checkTiles));
  streets?.addTo(map);

  const labelPane = map.createPane('districtLabels');
  labelPane.classList.add('mi-district-label-pane');
  const labelsLayer = L.layerGroup().addTo(map);
  const boundaries = L.geoJSON(null, {
    interactive: false,
    style: feature => region !== '全港' && regionOf(districtName(feature)) === region
      ? {...boundaryStyle, color: '#a68b70', fillColor: '#edce9b', fillOpacity: .25}
      : boundaryStyle,
  }).addTo(map);
  let labels = [];
  const labelMarkers = new Map();
  function updateLabels() {
    const project = ([lng, lat]) => {
      const p = map.latLngToLayerPoint([lat, lng]);
      return [p.x, p.y];
    };
    const positions = placeDistrictLabels(labels, project, {zoom: map.getZoom(), points});
    for (const [name, marker] of labelMarkers) {
      const point = positions.get(name);
      if (point) {
        marker.setLatLng([point[1], point[0]]);
        if (!labelsLayer.hasLayer(marker)) labelsLayer.addLayer(marker);
      } else {
        labelsLayer.removeLayer(marker);
      }
    }
  }
  function setDistricts(geojson) {
    boundaries.clearLayers();
    labelsLayer.clearLayers();
    labelMarkers.clear();
    boundaries.addData(geojson);
    labels = districtLabels(geojson);
    for (const {name, anchor} of labels) {
      const text = document.createElement('span');
      text.textContent = name;
      const marker = L.marker([anchor[1], anchor[0]], {
        pane: 'districtLabels', interactive: false, keyboard: false, alt: '',
        icon: L.divIcon({html: text, className: 'mi-district-label', iconSize: [0, 0], iconAnchor: [0, 0]}),
      });
      labelMarkers.set(name, marker);
    }
    updateLabels();
  }
  map.on('zoomend', updateLabels);

  const pins = points.map(point => {
    const {latitude, longitude} = point.entries[0];
    const pin = makePin(point);
    pin.addEventListener('click', event => {
      // At the overview scale the 44px buttons can overlap. Keep every real
      // coordinate tappable by assigning the overlap to the nearest centre.
      const id = event.detail ? nearestPin(touchContact || event, point.id) : point.id;
      touchContact = null;
      if (dialog.open) dialog.close();
      onCentre(id);
    });
    L.DomEvent.disableClickPropagation(pin);
    const marker = L.marker([latitude, longitude], {
      icon: L.divIcon({html: pin, className: 'mi-street-marker', iconSize: [44, 44], iconAnchor: [22, 22]}),
      keyboard: false, riseOnHover: true, zIndexOffset: point.count || 0,
    }).addTo(map);
    return {point, marker, pin, tag:pin.querySelector('.mi-pin-tag')};
  });
  function constrainPinTags() {
    const width = canvas.clientWidth, margin = 6;
    if (disposed || !width) return;
    canvas.style.setProperty('--mi-tag-max-width', (width - 2 * margin) + 'px');
    const placements = pins.map(({marker, tag}) => {
      const {x, y} = map.latLngToContainerPoint(marker.getLatLng());
      const half = tag.getBoundingClientRect().width / 2;
      const inside = x >= 0 && x <= width && y >= 0 && y <= canvas.clientHeight;
      return {
        shift: inside ? Math.max(half + margin, Math.min(width - half - margin, x)) - x : 0,
        below: inside && y < 24 + tag.offsetHeight + margin,
      };
    });
    placements.forEach(({shift, below}, i) => {
      pins[i].pin.style.setProperty('--mi-tag-shift', shift + 'px');
      pins[i].pin.classList.toggle('tag-below', below);
    });
  }
  map.on('move zoomend viewreset resize', constrainPinTags);
  const tagSizes = new ResizeObserver(constrainPinTags);
  for (const {tag} of pins) tagSizes.observe(tag);
  let touchContact = null;
  canvas.addEventListener('pointerdown', () => { touchContact = null; });
  canvas.addEventListener('pointerup', event => {
    if (event.isPrimary && event.pointerType === 'touch') {
      touchContact = {clientX:event.clientX, clientY:event.clientY};
    }
  });
  function nearestPin(contact, fallback) {
    let id = fallback, distance = Infinity;
    for (const {point, pin} of pins) {
      const rect = pin.getBoundingClientRect();
      const dx = contact.clientX - rect.left - rect.width / 2, dy = contact.clientY - rect.top - rect.height / 2;
      const separation = dx * dx + dy * dy;
      if (Math.abs(dx) <= rect.width / 2 && Math.abs(dy) <= rect.height / 2 && separation < distance) {
        id = point.id;
        distance = separation;
      }
    }
    return id;
  }

  function setRegion(value) {
    region = value;
    boundaries.resetStyle();
    for (const {point, pin} of pins) {
      pin.classList.toggle('is-dimmed', region !== '全港' && regionOf(point.district) !== region);
    }
  }
  function updateSelection(id) {
    for (const {point, marker, pin} of pins) {
      const active = point.id === id || point.entries.some(entry => entry.id === id);
      pin.setAttribute('aria-pressed', String(active));
      marker.setZIndexOffset(active ? 2000 : point.count || 0);
    }
    constrainPinTags();
  }
  function focus(id, animate = false) {
    if (!canvas.clientWidth || !canvas.clientHeight) {
      pendingView = () => focus(id);
      return;
    }
    pendingView = null;
    const match = pins.find(({point}) => point.id === id || point.entries.some(entry => entry.id === id));
    if (!match) return;
    stopFlight();
    const target = match.marker.getLatLng(), zoom = Math.max(map.getZoom(), 14);
    flying = animate && !reduced.matches;
    if (flying) map.flyTo(target, zoom, {duration:.32});
    else map.setView(target, zoom, {animate:false});
  }
  function fit(area = '全港', animate = false) {
    if (!canvas.clientWidth || !canvas.clientHeight) {
      pendingView = () => fit(area);
      return;
    }
    pendingView = null;
    stopFlight();
    const group = pins.filter(({point}) => regionOf(point.district) === area);
    const overview = area === '全港' || !group.length;
    const bounds = overview ? HONG_KONG : L.latLngBounds(group.map(({marker}) => marker.getLatLng()));
    const options = overview ? {padding:[8,10]} : {padding:[28,40], maxZoom:14};
    flying = animate && !reduced.matches;
    if (flying) map.flyToBounds(bounds, {...options, duration:.35});
    else map.fitBounds(bounds, {...options, animate:false});
  }
  function resize() {
    if (!canvas.clientWidth) stopFlight();
    if (!disposed && canvas.clientWidth && canvas.clientHeight) {
      map.invalidateSize({pan: false});
      pendingView?.();
      checkTiles();
    }
  }
  updateSelection(selected);
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  return {
    setDistricts, setRegion, updateSelection, focus, fit, resize,
    destroy() {
      disposed = true;
      reduced.removeEventListener('change', stopFlight);
      stopFlight();
      tagSizes.disconnect();
      observer.disconnect();
      if (dialog.open) dialog.close();
      dialog.remove();
      map.remove();
    },
  };
}
