import { districtLandRings } from './hk-district-land.js?v=41.0&rev=3';
import { regionOf } from './map-regions.js?v=41.0&rev=3';
export const districtName = feature => feature.properties?.name_zh || feature.properties?.['地區'] || '';

function polygonsOf(geometry) {
  if (geometry?.type === 'Polygon') return [geometry.coordinates];
  if (geometry?.type === 'MultiPolygon') return geometry.coordinates;
  if (geometry?.type === 'GeometryCollection') return geometry.geometries.flatMap(polygonsOf);
  return [];
}

// Shift to a local origin for numerical stability on small coastal rings.
function ringMoments(ring) {
  const [ox, oy] = ring[0];
  let twiceArea = 0, xMoment = 0, yMoment = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ax = ring[j][0] - ox, ay = ring[j][1] - oy;
    const bx = ring[i][0] - ox, by = ring[i][1] - oy;
    const cross = ax * by - bx * ay;
    twiceArea += cross;
    xMoment += (ax + bx) * cross;
    yMoment += (ay + by) * cross;
  }
  return {
    area: Math.abs(twiceArea) / 2,
    centre: twiceArea ? [ox + xMoment / (3 * twiceArea), oy + yMoment / (3 * twiceArea)] : ring[0],
  };
}

function insideRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}
function insidePolygon(point, polygon) {
  return insideRing(point, polygon[0]) && !polygon.slice(1).some(hole => insideRing(point, hole));
}

// The bundled shoreline is generalised at .0009 degrees. Keep candidates
// farther inland than that tolerance, including around small reservoirs.
function awayFromShore([x, y], rings) {
  const margin = .0012;
  return rings.every(ring => ring.every(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length];
    if (x < Math.min(ax, bx) - margin || x > Math.max(ax, bx) + margin ||
        y < Math.min(ay, by) - margin || y > Math.max(ay, by) + margin) return true;
    const dx = bx - ax, dy = by - ay, length2 = dx * dx + dy * dy;
    const t = length2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length2)) : 0;
    return (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2 > margin ** 2;
  }));
}

function labelFor(feature) {
  const name = districtName(feature);
  const polygons = polygonsOf(feature.geometry).filter(poly => poly[0]?.length >= 4);
  if (!polygons.length || !name) return null;
  const largest = polygons.reduce((best, p) => ringMoments(p[0]).area > ringMoments(best[0]).area ? p : best);
  // Official administrative boundaries include sea. Use the largest dry-land
  // component for placement; the displayed outline remains the official polygon.
  const land = districtLandRings[name] || largest;
  const valid = point => insidePolygon(point, land) && insidePolygon(point, largest) && awayFromShore(point, land);
  const shell = land[0], outer = ringMoments(shell);
  let area = outer.area;
  let mx = outer.centre[0] * area, my = outer.centre[1] * area;
  for (const ring of land.slice(1)) {
    const hole = ringMoments(ring);
    area -= hole.area;
    mx -= hole.area * hole.centre[0];
    my -= hole.area * hole.centre[1];
  }
  const centre = area > 0 ? [mx / area, my / area] : outer.centre;
  const xs = shell.map(p => p[0]), ys = shell.map(p => p[1]);
  const west = Math.min(...xs), south = Math.min(...ys);
  const width = Math.max(...xs) - west, height = Math.max(...ys) - south;
  const candidates = [];
  if (valid(centre)) candidates.push(centre);
  // Interior alternatives let neighbouring district names avoid one another,
  // without moving the text into the sea or across an administrative boundary.
  for (let row = 0; row < 11; row++) {
    for (let col = 0; col < 11; col++) {
      const point = [west + (col + .5) * width / 11, south + (row + .5) * height / 11];
      if (valid(point)) candidates.push(point);
    }
  }
  const distance = ([x, y]) => ((x - centre[0]) * .925) ** 2 + (y - centre[1]) ** 2;
  candidates.sort((a, b) => distance(a) - distance(b));
  return candidates.length ? {name, region: regionOf(name), area, anchor: candidates[0], candidates} : null;
}

export function districtLabels(geojson) {
  return (geojson?.features || []).map(labelFor).filter(Boolean);
}

const denseEmptyDistricts = new Set(['油尖旺區', '深水埗區', '黃大仙區', '東區']);
function intersects(a, b) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}
function box([x, y], halfWidth, halfHeight) {
  return {left: x - halfWidth, right: x + halfWidth, top: y - halfHeight, bottom: y + halfHeight};
}

// Both geographic renderers pass pixel coordinates at the current scale, so
// the collision margins are actual on-screen text sizes, not angular distances.
export function placeDistrictLabels(labels, project, {zoom, points = []}) {
  const occupied = [];
  const placements = new Map();
  const pinDistricts = new Set(points.map(point => point.district));
  const pins = points.map(point => {
    const {latitude, longitude} = point.entries[0];
    return box(project([longitude, latitude]), point.count ? 17 : 8, point.count ? 17 : 8);
  });
  const detailed = zoom >= 11.3;
  const visible = labels.filter(label =>
    detailed || pinDistricts.has(label.name) || !denseEmptyDistricts.has(label.name));
  // Dense districts have the fewest valid land positions. On the overview
  // favour names with centres when there isn't room for every label.
  visible.sort((a, b) => (detailed ? 0 : Number(pinDistricts.has(b.name)) - Number(pinDistricts.has(a.name))) || a.area - b.area);
  for (const label of visible) {
    let best, bestCost = Infinity;
    for (const [index, point] of label.candidates.entries()) {
      const rect = box(project(point), label.name.length * 6 + 2, 8.5);
      if (occupied.some(other => intersects(rect, other))) continue;
      const pinHits = pins.filter(pin => intersects(rect, pin)).length;
      if (!detailed && pinHits) continue;
      const cost = pinHits * label.candidates.length + index;
      if (cost < bestCost) { best = {point, rect}; bestCost = cost; }
      if (!pinHits) break;
    }
    if (best) {
      occupied.push(best.rect);
      placements.set(label.name, best.point);
    }
  }
  return placements;
}
