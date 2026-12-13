import { districtLabels, districtName, placeDistrictLabels } from './map-geography.js?v=41.0&rev=4';
import { hongKongLand } from './hk-land.js?v=41.0&rev=4';
import { regionOf } from './map-regions.js?v=41.0&rev=4';

const SVG = 'http://www.w3.org/2000/svg';
const hkExtent = [113.81, 22.13, 114.51, 22.58];
const cosLatitude = Math.cos(22.35 * Math.PI / 180);

function draw(tag, attributes, text) {
  const element = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  if (text !== undefined) element.textContent = text;
  return element;
}

function outline(geometry, project) {
  if (geometry?.type === 'GeometryCollection') return geometry.geometries.map(part => outline(part, project)).join(' ');
  const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
  return polygons.flatMap(polygon => polygon.map(ring => ring.map((point, i) => {
    const [x, y] = project(point);
    return `${i ? 'L' : 'M'}${x.toFixed(2)},${y.toFixed(2)}`;
  }).join('') + 'Z')).join(' ');
}

export function createDistrictAtlas(stage, points, onCentre) {
  const canvas = document.createElement('div');
  canvas.className = 'mi-atlas-canvas';
  const image = draw('svg', {class:'mi-atlas', role:'group', 'aria-label':'香港行政區與領養中心示意圖'});
  const land = draw('path', {class:'mi-atlas-land', 'fill-rule':'evenodd', 'aria-hidden':true});
  const terrain = draw('g', {'aria-hidden':true});
  const names = draw('g', {'aria-hidden':true, class:'mi-atlas-names'});
  image.append(land, terrain, names);
  canvas.append(image);
  stage.replaceChildren(canvas);

  const dialog = document.createElement('dialog');
  dialog.className = 'mi-fullscreen-dialog mi-atlas-dialog';
  dialog.setAttribute('aria-label', '全螢幕領養中心示意圖');
  const expand = document.createElement('button');
  expand.type = 'button';
  expand.className = 'mi-map-expand';
  expand.textContent = '全螢幕';
  expand.setAttribute('aria-haspopup', 'dialog');
  expand.addEventListener('click', () => {
    if (dialog.open) { dialog.close(); return; }
    dialog.append(canvas);
    expand.textContent = '退出全螢幕';
    dialog.showModal();
    expand.focus({preventScroll:true});
  });
  dialog.addEventListener('close', () => {
    if (!stage.contains(dialog)) return;
    stage.prepend(canvas);
    expand.textContent = '全螢幕';
    expand.focus({preventScroll:true});
  });
  canvas.append(expand);
  stage.append(dialog);

  function selectMarker(id) {
    if (dialog.open) dialog.close();
    onCentre(id);
  }

  let region = '全港', extent = hkExtent, labels = [];
  const features = new Map(), markers = [];
  const maxCount = Math.max(1, ...points.map(point => point.count));
  for (const point of points) {
    const c = point.entries[0], count = point.count ? `${point.count} 則待領養檔案` : '尚無可對應的檔案';
    const group = draw('g', {class:point.count ? 'mi-marker' : 'mi-marker mi-empty', 'data-point':point.id,
      tabindex:'0', role:'button', 'aria-label':point.name + '，' + count});
    const radius = point.count ? 9 + Math.sqrt(point.count / maxCount) * 6 : 5;
    group.append(draw('title', {}, point.name + ' · ' + count), draw('circle', {r:22, fill:'transparent'}),
      draw('circle', {r:radius, class:'mi-marker-bubble', 'pointer-events':'none'}));
    if (point.count) group.append(draw('text', {x:0, y:0}, point.count));
    group.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        selectMarker(point.id);
      }
    });
    image.append(group);
    markers.push({point, group, lonLat:[c.longitude, c.latitude], x:0, y:0});
  }

  // A touch browser can shift click to the centre of a neighbouring SVG button.
  // Resolve the original contact position against the projected centres.
  let touch = null;
  image.addEventListener('pointerdown', () => { touch = null; });
  image.addEventListener('pointerup', event => {
    if (event.isPrimary && event.pointerType === 'touch') touch = [event.clientX, event.clientY];
  });
  image.addEventListener('click', event => {
    if (!event.detail) {
      const id = event.target.closest('[data-point]')?.dataset.point;
      if (id) selectMarker(id);
      return;
    }
    const position = image.createSVGPoint();
    [position.x, position.y] = touch || [event.clientX, event.clientY];
    touch = null;
    const local = position.matrixTransform(image.getScreenCTM().inverse());
    let nearest = null, distance = 22;
    for (const mark of markers) {
      const separation = Math.hypot(local.x - mark.x, local.y - mark.y);
      if (separation <= distance) { distance = separation; nearest = mark; }
    }
    if (nearest) selectMarker(nearest.point.id);
  });

  function render() {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    image.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const [west,south,east,north] = extent;
    const midX = (west + east) / 2, midY = (south + north) / 2;
    const scale = Math.min((width - 54) / Math.max(.028, east - west), (height - 64) * cosLatitude / Math.max(.028, north - south));
    const project = ([lng, lat]) => [width / 2 + (lng - midX) * scale, height / 2 + (midY - lat) * scale / cosLatitude];
    land.setAttribute('d', outline(hongKongLand, project));
    for (const [feature, path] of features) path.setAttribute('d', outline(feature.geometry, project));
    for (const mark of markers) {
      [mark.x, mark.y] = project(mark.lonLat);
      mark.group.setAttribute('transform', `translate(${mark.x} ${mark.y})`);
      const visible = mark.x >= 0 && mark.x <= width && mark.y >= 0 && mark.y <= height;
      mark.group.setAttribute('visibility', visible ? 'visible' : 'hidden');
    }
    names.replaceChildren();
    const zoom = Math.log2(scale * 360 / 256);
    for (const [name, point] of placeDistrictLabels(labels, project, {zoom, points})) {
      const [x, y] = project(point);
      if (x < 0 || x > width || y < 0 || y > height) continue;
      names.append(draw('text', {x, y}, name));
    }
  }

  function fit(scope) {
    const visible = markers.filter(({point}) => regionOf(point.district) === scope);
    if (scope === '全港' || !visible.length) extent = hkExtent;
    else {
      const xs = visible.map(m => m.lonLat[0]), ys = visible.map(m => m.lonLat[1]);
      extent = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    }
    render();
  }
  function setRegion(scope) {
    region = scope;
    for (const [feature, path] of features) path.classList.toggle('is-region', region === regionOf(districtName(feature)));
    for (const {point, group} of markers) group.classList.toggle('is-dimmed', region !== '全港' && region !== regionOf(point.district));
  }
  const observer = new ResizeObserver(render);
  observer.observe(canvas);
  return {
    setDistricts(collection) {
      features.clear();
      terrain.replaceChildren();
      for (const feature of collection.features) {
        const path = draw('path', {class:'mi-terrain', 'fill-rule':'evenodd'});
        terrain.append(path);
        features.set(feature, path);
      }
      labels = districtLabels(collection);
      setRegion(region);
      render();
    },
    setRegion, fit, resize:render,
    updateSelection(id) {
      for (const {point, group} of markers) group.setAttribute('aria-pressed', String(point.id === id || point.entries.some(entry => entry.id === id)));
    },
    focus(id) {
      const mark = markers.find(({point}) => point.id === id || point.entries.some(entry => entry.id === id));
      if (!mark) { fit(region); return; }
      extent = [...mark.lonLat, ...mark.lonLat];
      render();
    },
    destroy() {
      observer.disconnect();
      if (dialog.open) dialog.close();
      dialog.remove();
    },
  };
}
