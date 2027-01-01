// 行旅图志的世界地图基元：零依赖，把 WGS84 [lng, lat] 画成宣纸风 SVG。
// 底图 assets/world-110m.json 是公有领域 Natural Earth 1:110m 陆地，未预投影。
// 不监听滚轮，也不调用 preventDefault，避免挡住页面纵向滚动。
//
// createAtlasMap(container, options?) → atlas
// container 需要有高度；地图铺满它。
// options.baseUrl      默认 'assets/world-110m.json'
// options.autoload     默认 true，创建后立即 loadBaseMap
// options.cssHref      默认与本文件同目录的 atlas-map.css
// options.camera       { center: [lng, lat], zoom }，zoom 钳制到 1–12；缺省为中国/东亚总览
// options.transitionMs 镜头过渡毫秒，默认 480；0 或系统减少动态时不动画
//
// atlas.loadBaseMap(source?)  source 为 URL 或 GeoJSON 对象，返回 Promise<FeatureCollection>
// atlas.setEvents(events)     清单事件 { collection, slug, geo }，或直接的 geo 对象
// atlas.focusEvent(event)     有 geo 则聚焦并套用 geo.camera（没有就拟合）；null 或无 geo 则回拉总览
// atlas.focusChinaOverview(noteText?)  平滑回到 CHINA_OVERVIEW，并显示注记
// atlas.setRouteThrough(through)        揭示到第 through 站（含）及之前路段，不改镜头。聚焦时只裁剪该航线；未聚焦时裁剪全部航线
// atlas.setCamera(camera, { animate }?) 平滑过渡；中心纬度钳制到约 -60°–78°N
// atlas.resize()
// atlas.destroy()
//
// 航线按大圆采样，并在反经线处拆成两段，避免跨洋连线横穿整张图。
// segment 样式：任一端为 extension → 延伸段；否则任一端为 passage → 中转段；否则实线 stop。

const SVG_NS = 'http://www.w3.org/2000/svg';
const MERCATOR_LIMIT = 85.05112878;
let mapCount = 0;

export const DEFAULT_BASE_URL = 'assets/world-110m.json';
export const VIEW_LAT = { min: -60, max: 78 };
export const CHINA_OVERVIEW = { center: [108, 35], zoom: 3.5 };
export const CHINA_NOTE = '全国性事件，未指明具体城市';

export function projectMercator(lng, lat) {
  const limited = Math.max(-MERCATOR_LIMIT, Math.min(MERCATOR_LIMIT, lat));
  const φ = limited * Math.PI / 180;
  return [lng, Math.log(Math.tan(Math.PI / 4 + φ / 2)) * (180 / Math.PI)];
}

export function projectSvg(lng, lat) {
  const [x, y] = projectMercator(lng, lat);
  return [x, -y];
}

export function normalizeCamera(camera) {
  const center = Array.isArray(camera?.center) ? camera.center : CHINA_OVERVIEW.center;
  const lng = Number(center[0]);
  const lat = Number(center[1]);
  let zoom = Number(camera?.zoom);
  if (!Number.isFinite(zoom)) zoom = CHINA_OVERVIEW.zoom;
  return {
    center: [
      Number.isFinite(lng) ? wrapDelta(lng) : CHINA_OVERVIEW.center[0],
      Number.isFinite(lat) ? Math.min(VIEW_LAT.max, Math.max(VIEW_LAT.min, lat)) : CHINA_OVERVIEW.center[1],
    ],
    zoom: Math.min(12, Math.max(1, zoom)),
  };
}

export function cameraViewBox(camera, aspect) {
  const cam = normalizeCamera(camera);
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const [cx, cy] = projectSvg(cam.center[0], cam.center[1]);
  const width = 360 / 2 ** (cam.zoom - 1);
  const height = width / safeAspect;
  const x = cx - width / 2;
  const y = cy - height / 2;
  return { x, y, width, height, viewBox: `${x} ${y} ${width} ${height}` };
}

export function geoOf(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.geo && typeof item.geo === 'object') return item.geo;
  if (typeof item.mode === 'string') return item;
  return null;
}

export function segmentKind(from, to) {
  const kinds = [from?.kind || 'stop', to?.kind || 'stop'];
  if (kinds.includes('extension')) return 'extension';
  if (kinds.includes('passage')) return 'passage';
  return 'stop';
}

export function sliceRoute(waypoints, through) {
  const list = Array.isArray(waypoints) ? waypoints : [];
  if (!list.length) return { through: 0, waypoints: [], segments: [] };
  let index = through == null || !Number.isFinite(Number(through)) ? list.length - 1 : Math.floor(Number(through));
  index = Math.min(list.length - 1, Math.max(0, index));
  const shown = list.slice(0, index + 1);
  const segments = [];
  for (let i = 1; i < shown.length; i++) {
    segments.push({ from: shown[i - 1], to: shown[i], kind: segmentKind(shown[i - 1], shown[i]) });
  }
  return { through: index, waypoints: shown, segments };
}

function seamCut(prev, cur) {
  const exitLng = prev[0] >= 0 ? 180 : -180;
  const enterLng = -exitLng;
  const unwrapped = cur[0] + (prev[0] >= 0 && cur[0] < 0 ? 360 : prev[0] < 0 && cur[0] > 0 ? -360 : 0);
  const denom = unwrapped - prev[0];
  const t = denom === 0 ? 0 : Math.min(1, Math.max(0, (exitLng - prev[0]) / denom));
  return { exit: [exitLng, prev[1] + (cur[1] - prev[1]) * t], enter: [enterLng, prev[1] + (cur[1] - prev[1]) * t] };
}

export function splitAntimeridian(points) {
  if (!points?.length) return [];
  const parts = [];
  let current = [[points[0][0], points[0][1]]];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const cur = points[i];
    if (Math.abs(cur[0] - prev[0]) <= 180) {
      current.push([cur[0], cur[1]]);
      continue;
    }
    const seam = seamCut(prev, cur);
    current.push(seam.exit);
    if (current.length >= 2) parts.push(current);
    current = [seam.enter, [cur[0], cur[1]]];
  }
  if (current.length >= 2) parts.push(current);
  return parts;
}

function toVector(lng, lat) {
  const λ = lng * Math.PI / 180;
  const φ = lat * Math.PI / 180;
  const cosφ = Math.cos(φ);
  return [cosφ * Math.cos(λ), cosφ * Math.sin(λ), Math.sin(φ)];
}

function fromVector(v) {
  return [Math.atan2(v[1], v[0]) * 180 / Math.PI, Math.atan2(v[2], Math.hypot(v[0], v[1])) * 180 / Math.PI];
}

export function greatCircle(a, b, steps) {
  const va = toVector(a[0], a[1]);
  const vb = toVector(b[0], b[1]);
  const dot = va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2];
  const omega = Math.acos(Math.min(1, Math.max(-1, dot)));
  const count = steps ?? Math.max(8, Math.ceil(omega / (Math.PI / 36)));
  if (!Number.isFinite(omega) || omega < 1e-8) return [[a[0], a[1]], [b[0], b[1]]];
  const sin = Math.sin(omega);
  const points = [];
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const s1 = Math.sin((1 - t) * omega) / sin;
    const s2 = Math.sin(t * omega) / sin;
    points.push(fromVector([va[0] * s1 + vb[0] * s2, va[1] * s1 + vb[1] * s2, va[2] * s1 + vb[2] * s2]));
  }
  points[0] = [a[0], a[1]];
  points[points.length - 1] = [b[0], b[1]];
  return points;
}

export function traceRoute(waypoints, steps) {
  const parts = [];
  for (let i = 1; i < (waypoints?.length || 0); i++) {
    const from = waypoints[i - 1];
    const to = waypoints[i];
    if (!Array.isArray(from?.coord) || !Array.isArray(to?.coord)) continue;
    const kind = segmentKind(from, to);
    for (const line of splitAntimeridian(greatCircle(from.coord, to.coord, steps))) parts.push({ kind, line });
  }
  return parts;
}

function closeRing(points) {
  const ring = [];
  for (const point of points) {
    const last = ring[ring.length - 1];
    if (!last || last[0] !== point[0] || last[1] !== point[1]) ring.push(point);
  }
  if (ring.length < 3) return null;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]);
  return ring.length >= 4 ? ring : null;
}

export function splitRing(ring) {
  if (!ring || ring.length < 4) return [];
  const chains = [];
  let chain = [[ring[0][0], ring[0][1]]];
  let jumped = false;
  for (let i = 1; i < ring.length; i++) {
    const prev = ring[i - 1];
    const cur = ring[i];
    if (Math.abs(cur[0] - prev[0]) <= 180) {
      chain.push([cur[0], cur[1]]);
      continue;
    }
    jumped = true;
    const seam = seamCut(prev, cur);
    chain.push(seam.exit);
    chains.push(chain);
    chain = [seam.enter, [cur[0], cur[1]]];
  }
  chains.push(chain);
  return chains.map(points => {
    const closed = closeRing(points);
    if (!closed) return null;
    if (jumped && Math.abs(closed[0][0] - closed[closed.length - 2][0]) > 180) return null;
    return closed;
  }).filter(Boolean);
}

function intersectLat(a, b, lat) {
  const dy = b[1] - a[1];
  if (dy === 0) return [b[0], lat];
  const t = (lat - a[1]) / dy;
  return [a[0] + (b[0] - a[0]) * t, lat];
}

export function clipRingToLat(ring, minLat = VIEW_LAT.min, maxLat = VIEW_LAT.max) {
  return clipHorizontal(clipHorizontal(ring, minLat, true), maxLat, false);
}

function clipHorizontal(ring, lat, keepAbove) {
  if (!ring || ring.length < 2) return [];
  const inside = point => keepAbove ? point[1] >= lat - 1e-9 : point[1] <= lat + 1e-9;
  const out = [];
  const push = point => {
    const last = out[out.length - 1];
    if (!last || last[0] !== point[0] || last[1] !== point[1]) out.push(point);
  };
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1];
    const b = ring[i];
    const aIn = inside(a);
    const bIn = inside(b);
    if (aIn && bIn) push(b);
    else if (aIn && !bIn) push(intersectLat(a, b, lat));
    else if (!aIn && bIn) {
      push(intersectLat(a, b, lat));
      push(b);
    }
  }
  if (out.length < 3) return [];
  if (out[0][0] !== out[out.length - 1][0] || out[0][1] !== out[out.length - 1][1]) out.push([out[0][0], out[0][1]]);
  return out.length >= 4 ? out : [];
}

function ringContains(ring, point) {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const [x1, y1] = ring[i - 1];
    const [x2, y2] = ring[i];
    if ((y1 > point[1]) !== (y2 > point[1]) && point[0] < ((x2 - x1) * (point[1] - y1)) / (y2 - y1) + x1) inside = !inside;
  }
  return inside;
}

function fmt(n) {
  return String(Math.round(n * 1000) / 1000);
}

function ringPath(ring) {
  const clipped = clipRingToLat(ring);
  if (clipped.length < 4) return '';
  let d = '';
  const last = clipped.length - 1;
  const end = clipped[0][0] === clipped[last][0] && clipped[0][1] === clipped[last][1] ? last : clipped.length;
  for (let i = 0; i < end; i++) {
    const [x, y] = projectSvg(clipped[i][0], clipped[i][1]);
    d += `${i ? 'L' : 'M'}${fmt(x)} ${fmt(y)}`;
  }
  return `${d}Z`;
}

export function geometryToPath(geometry) {
  const polygons = [];
  collectPolygons(geometry, polygons);
  return polygons.map(polygon => {
    const exteriors = splitRing(polygon[0]);
    const holes = polygon.slice(1).flatMap(splitRing);
    return exteriors.map(exterior => [exterior, ...holes.filter(hole => ringContains(exterior, hole[0]))].map(ringPath).join('')).join('');
  }).join('');
}

function collectPolygons(geometry, polygons) {
  if (!geometry) return;
  if (geometry.type === 'Polygon') polygons.push(geometry.coordinates);
  else if (geometry.type === 'MultiPolygon') polygons.push(...geometry.coordinates);
  else if (geometry.type === 'GeometryCollection') geometry.geometries.forEach(item => collectPolygons(item, polygons));
}

export function fitCamera(geo) {
  if (geo?.camera?.center && Number.isFinite(Number(geo.camera.zoom))) return normalizeCamera(geo.camera);
  if (geo?.mode === 'point' && Array.isArray(geo.coord)) return normalizeCamera({ center: geo.coord, zoom: 5 });
  const bounds = boundsOf(geo);
  if (!bounds) return { ...CHINA_OVERVIEW, center: [...CHINA_OVERVIEW.center] };
  const lngSpan = Math.max(bounds.east - bounds.west, 0.4);
  const latSpan = Math.abs(projectMercator(0, bounds.north)[1] - projectMercator(0, bounds.south)[1]);
  const route = geo?.mode === 'route';
  const span = Math.max(lngSpan, latSpan, 0.4) * (route ? 2 : 1.45);
  return normalizeCamera({
    center: [(bounds.west + bounds.east) / 2, (bounds.south + bounds.north) / 2],
    zoom: Math.min(route ? 6 : 12, 1 + Math.log2(360 / span)),
  });
}

function boundsOf(geo) {
  const points = [];
  if (geo?.mode === 'region' && Array.isArray(geo.bbox)) {
    const [west, south, east, north] = geo.bbox;
    points.push([west, south], [east, north]);
  } else if (geo?.mode === 'route') {
    // 沿行进方向展开经度，跨反经线时框住太平洋，而不是欧亚大陆。
    for (const { coord } of geo.waypoints || []) {
      if (!Array.isArray(coord)) continue;
      const previous = points.at(-1)?.[0] ?? coord[0];
      points.push([previous + wrapDelta(coord[0] - previous), coord[1]]);
    }
  } else if (Array.isArray(geo?.coord)) points.push(geo.coord);
  if (!points.length) return null;
  return {
    west: Math.min(...points.map(point => point[0])),
    east: Math.max(...points.map(point => point[0])),
    south: Math.min(...points.map(point => point[1])),
    north: Math.max(...points.map(point => point[1])),
  };
}

function graticulePath() {
  const lines = [];
  for (let lng = -180; lng <= 180; lng += 30) {
    const [x1, y1] = projectSvg(lng, VIEW_LAT.min);
    const [x2, y2] = projectSvg(lng, VIEW_LAT.max);
    lines.push(`M${fmt(x1)} ${fmt(y1)}L${fmt(x2)} ${fmt(y2)}`);
  }
  for (const lat of [-60, -30, 0, 30, 60]) {
    const [x1, y1] = projectSvg(-180, lat);
    const [x2, y2] = projectSvg(180, lat);
    lines.push(`M${fmt(x1)} ${fmt(y1)}L${fmt(x2)} ${fmt(y2)}`);
  }
  return lines.join('');
}

function sameEvent(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  return Boolean(a.collection && a.slug && a.collection === b.collection && a.slug === b.slug);
}

function toneOf(item) {
  return item?.collection === 'china' || item?.collection === 'church' ? item.collection : '';
}

function reducedMotion() {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function ensureCss(href) {
  if (document.getElementById('atlas-map-css')) return;
  const link = document.createElement('link');
  link.id = 'atlas-map-css';
  link.rel = 'stylesheet';
  link.href = href;
  document.head.appendChild(link);
}

export function createAtlasMap(container, options = {}) {
  if (!container || typeof document === 'undefined') throw new Error('createAtlasMap 需要浏览器中的容器元素');
  const transitionMs = options.transitionMs ?? 480;
  const baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
  ensureCss(options.cssHref ?? new URL('./atlas-map.css', import.meta.url).href);

  const root = document.createElement('div');
  root.className = 'atlas-map';
  root.setAttribute('role', 'img');
  root.setAttribute('aria-label', '行旅地图');
  const stage = document.createElementNS(SVG_NS, 'svg');
  stage.setAttribute('class', 'atlas-map-stage');
  stage.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  const grid = document.createElementNS(SVG_NS, 'path');
  grid.setAttribute('class', 'atlas-graticule');
  grid.setAttribute('d', graticulePath());
  const land = document.createElementNS(SVG_NS, 'path');
  land.setAttribute('class', 'atlas-land');
  land.setAttribute('fill-rule', 'evenodd');
  const shapes = document.createElementNS(SVG_NS, 'g');
  // 在东西两侧复用同一底图，让镜头能平滑越过 ±180°。
  const world = document.createElementNS(SVG_NS, 'g');
  const worldId = `atlas-world-${++mapCount}`;
  world.setAttribute('id', worldId);
  world.append(grid, land, shapes);
  stage.append(world);
  for (const offset of [-360, 360]) {
    const copy = document.createElementNS(SVG_NS, 'use');
    copy.setAttribute('href', `#${worldId}`);
    copy.setAttribute('x', String(offset));
    stage.append(copy);
  }
  const overlay = document.createElementNS(SVG_NS, 'svg');
  overlay.setAttribute('class', 'atlas-map-overlay');
  const noteEl = document.createElement('p');
  noteEl.className = 'atlas-note';
  noteEl.hidden = true;
  root.append(stage, overlay, noteEl);
  container.append(root);

  let camera = normalizeCamera(options.camera || CHINA_OVERVIEW);
  let events = [];
  let focus = null;
  let through = null;
  let note = '';
  let alive = true;
  let loadGen = 0;
  let raf = 0;
  let revealAnim = null;

  function cancelReveal() {
    if (revealAnim && revealAnim.raf) cancelAnimationFrame(revealAnim.raf);
    revealAnim = null;
  }

  function revealProgress() {
    if (!revealAnim) return 1;
    const t = (performance.now() - revealAnim.started) / revealAnim.duration;
    return Math.max(0, Math.min(1, t));
  }

  function items() {
    const list = events.slice();
    if (focus?.event && !list.some(item => sameEvent(item, focus.event))) list.push(focus.event);
    return list.filter(item => geoOf(item));
  }

  function drawShapes() {
    shapes.replaceChildren();
    for (const item of items()) {
      const geo = geoOf(item);
      if (geo.mode !== 'region' || !Array.isArray(geo.bbox)) continue;
      const [west, south, east, north] = geo.bbox;
      const [x, y] = projectSvg(west, north);
      const [x2, y2] = projectSvg(east, south);
      const rect = document.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('x', fmt(Math.min(x, x2)));
      rect.setAttribute('y', fmt(Math.min(y, y2)));
      rect.setAttribute('width', fmt(Math.abs(x2 - x)));
      rect.setAttribute('height', fmt(Math.abs(y2 - y)));
      rect.setAttribute('class', ['atlas-region', toneOf(item), focus && !sameEvent(item, focus.event) ? 'is-dim' : ''].filter(Boolean).join(' '));
      shapes.append(rect);
    }
  }

  function render() {
    if (!alive) return;
    const { width, height } = root.getBoundingClientRect();
    if (width === 0 || height === 0) return;
    const box = cameraViewBox(camera, width / height);
    stage.setAttribute('viewBox', box.viewBox);
    stage.setAttribute('width', String(width));
    stage.setAttribute('height', String(height));
    overlay.setAttribute('viewBox', `0 0 ${width} ${height}`);
    overlay.setAttribute('width', String(width));
    overlay.setAttribute('height', String(height));
    overlay.replaceChildren();
    const screen = (lng, lat, anchor = lng) => {
      const offset = 360 * Math.round((camera.center[0] - anchor) / 360);
      const [x, y] = projectSvg(lng + offset, lat);
      return [(x - box.x) / box.width * width, (y - box.y) / box.height * height];
    };
    for (const item of items()) drawItem(item, screen, width, height);
    noteEl.hidden = note === '';
    noteEl.textContent = note;
  }

  function drawItem(item, screen, width, height) {
    const geo = geoOf(item);
    const dim = focus && !sameEvent(item, focus.event) ? 'is-dim' : '';
    const tone = toneOf(item);
    if (geo.mode === 'point' && Array.isArray(geo.coord)) {
      drawMarker(screen(...geo.coord), geo.place || item.title || '', 'stop', tone, dim);
    } else if (geo.mode === 'region' && Array.isArray(geo.bbox)) {
      const [west, south, east, north] = geo.bbox;
      drawLabel(screen((west + east) / 2, (south + north) / 2), geo.label || item.title || '', tone, dim);
    } else if (geo.mode === 'route') {
      const clipThisRoute = !focus || sameEvent(item, focus.event);
      const revealed = sliceRoute(geo.waypoints, clipThisRoute ? through : null);
      const animating = clipThisRoute && revealAnim;
      const progress = animating ? revealProgress() : 1;
      const animFrom = animating ? revealAnim.fromThrough : null;
      const animTo = animating ? revealAnim.toThrough : null;
      const newCount = animating ? Math.max(1, animTo - animFrom) : 1;
      const fractionAt = index => {
        if (!animating) return 1;
        if (index <= animFrom) return 1;
        if (index > animTo) return 0;
        return Math.max(0, Math.min(1, progress * newCount - (index - animFrom - 1)));
      };
      for (let i = 1; i < revealed.waypoints.length; i++) {
        const fraction = fractionAt(i);
        if (fraction <= 0) continue;
        const from = revealed.waypoints[i - 1];
        const to = revealed.waypoints[i];
        const kind = segmentKind(from, to);
        const parts = traceRoute([from, to]).map(({ line }) => {
          // 同一段必须投到同一份底图上，否则背向镜头的一段会横穿画面。
          const anchor = (line[0][0] + line.at(-1)[0]) / 2;
          return line.map(([lng, lat]) => screen(lng, lat, anchor));
        });
        const clipped = fraction >= 1 ? parts : clipPolylineParts(parts, fraction);
        for (const line of clipped) {
          if (line.length < 2) continue;
          const polyline = document.createElementNS(SVG_NS, 'polyline');
          polyline.setAttribute('class', ['atlas-route', kind, tone, dim].filter(Boolean).join(' '));
          polyline.setAttribute('points', line.map(point => point.map(fmt).join(',')).join(' '));
          overlay.append(polyline);
        }
      }
      const positions = revealed.waypoints.map(point => screen(...point.coord));
      for (const [i, waypoint] of revealed.waypoints.entries()) {
        const appear = animating ? fractionAt(i) : 1;
        if (appear <= 0) continue;
        const [x, y] = positions[i];
        const caption = waypoint.kind === 'extension' ? waypoint.caption : '';
        // 相邻两站分侧排字；已走过的站点靠近标题或底部注记时只留圆点。
        const old = through != null && i < revealed.through - 1;
        const edge = x < 12 || x > width - 12 || y < height * 0.2 || y > height * 0.8;
        const room = 20 + Math.max(waypoint.name.length * 12, (caption?.length || 0) * 11);
        const left = x + room > width || positions.some(([px, py]) => px > x && px - x < room && Math.abs(py - y) < 22);
        drawMarker(positions[i], old && edge ? '' : waypoint.name, waypoint.kind || 'stop', tone, dim, caption, appear, left);
      }
    }
  }

  function drawMarker([x, y], label, kind, tone, dim, caption = '', appear = 1, left = false) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const group = document.createElementNS(SVG_NS, 'g');
    group.setAttribute('class', ['atlas-marker', kind, tone, dim].filter(Boolean).join(' '));
    group.setAttribute('transform', `translate(${fmt(x)} ${fmt(y)})`);
    if (appear < 1) group.setAttribute('opacity', fmt(Math.max(0, appear)));
    if (kind === 'extension') {
      const diamond = document.createElementNS(SVG_NS, 'polygon');
      diamond.setAttribute('points', '0,-6 5.5,0 0,6 -5.5,0');
      group.append(diamond);
    } else {
      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('r', '4.5');
      group.append(circle);
    }
    if (label) drawLabelText(group, label, caption, left);
    overlay.append(group);
  }

  function drawLabel(screenPoint, label, tone, dim) {
    if (!label) return;
    const [x, y] = screenPoint;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const group = document.createElementNS(SVG_NS, 'g');
    group.setAttribute('class', ['atlas-marker', 'region-label', tone, dim].filter(Boolean).join(' '));
    group.setAttribute('transform', `translate(${fmt(x)} ${fmt(y)})`);
    drawLabelText(group, label, '');
    overlay.append(group);
  }

  function drawLabelText(group, label, caption, left) {
    const text = document.createElementNS(SVG_NS, 'text');
    text.setAttribute('class', 'atlas-label');
    text.setAttribute('x', left ? '-8' : '8');
    if (left) text.setAttribute('text-anchor', 'end');
    text.setAttribute('y', '4');
    text.textContent = label;
    group.append(text);
    if (caption) {
      const sub = document.createElementNS(SVG_NS, 'text');
      sub.setAttribute('class', 'atlas-marker-caption');
      sub.setAttribute('x', left ? '-8' : '8');
      if (left) sub.setAttribute('text-anchor', 'end');
      sub.setAttribute('y', '24');
      sub.textContent = caption;
      group.append(sub);
    }
  }

  function setCamera(next, opts = {}) {
    const to = normalizeCamera(next);
    cancelAnimationFrame(raf);
    const duration = opts.duration ?? transitionMs;
    const animate = opts.animate !== false && transitionMs > 0 && duration > 0 && !reducedMotion();
    if (!animate) {
      camera = to;
      render();
      return;
    }
    const from = camera;
    const dLng = wrapDelta(to.center[0] - from.center[0]);
    const dLat = to.center[1] - from.center[1];
    const dZoom = to.zoom - from.zoom;
    const started = performance.now();
    const step = now => {
      if (!alive) return;
      const t = Math.min(1, (now - started) / duration);
      const e = t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2;
      camera = normalizeCamera({
        center: [from.center[0] + dLng * e, from.center[1] + dLat * e],
        zoom: from.zoom + dZoom * e,
      });
      render();
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }

  function focusChinaOverview(noteText, opts = {}) {
    cancelReveal();
    focus = null;
    through = null;
    note = noteText == null ? CHINA_NOTE : String(noteText);
    drawShapes();
    setCamera(CHINA_OVERVIEW, { animate: opts.animate });
  }

  function focusEvent(event, opts = {}) {
    const geo = geoOf(event);
    if (!geo) {
      focusChinaOverview(undefined, opts);
      return;
    }
    cancelReveal();
    focus = { event, geo };
    through = null;
    note = '';
    drawShapes();
    if (!opts.keepCamera) setCamera(fitCamera(geo), { animate: opts.animate });
  }

  function setRouteThrough(index, opts = {}) {
    const from = through == null ? null : Math.floor(Number(through));
    const raw = Number(index);
    const next = index == null || !Number.isFinite(raw) ? null : Math.floor(raw);
    cancelReveal();
    through = next;
    const shouldAnimate = opts.animate !== false && !reducedMotion() &&
      from != null && next != null && next > from;
    if (!shouldAnimate) {
      render();
      return;
    }
    const duration = opts.duration ?? 560;
    revealAnim = { fromThrough: from, toThrough: next, started: performance.now(), duration, raf: 0 };
    const tick = now => {
      if (!alive || !revealAnim) return;
      if (now - revealAnim.started >= revealAnim.duration) {
        revealAnim = null;
        render();
        return;
      }
      render();
      revealAnim.raf = requestAnimationFrame(tick);
    };
    render();
    revealAnim.raf = requestAnimationFrame(tick);
  }

  function setEvents(list) {
    events = Array.isArray(list) ? list.slice() : [];
    drawShapes();
    render();
  }

  async function loadBaseMap(source = baseUrl) {
    const generation = ++loadGen;
    let geo = source;
    if (typeof source === 'string') {
      const response = await fetch(source);
      if (!response.ok) throw new Error(`底图加载失败（${response.status}）：${source}`);
      geo = await response.json();
    }
    if (!alive || generation !== loadGen) return geo;
    if (!geo || geo.type !== 'FeatureCollection' || !Array.isArray(geo.features)) {
      throw new Error('底图不是 GeoJSON FeatureCollection');
    }
    land.setAttribute('d', geo.features.map(feature => geometryToPath(feature.geometry)).join(''));
    render();
    return geo;
  }

  function resize() {
    render();
  }

  function destroy() {
    alive = false;
    cancelAnimationFrame(raf);
    cancelReveal();
    observer.disconnect();
    root.remove();
  }

  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => render()) : { observe() {}, disconnect() {} };
  observer.observe(root);
  render();
  if (options.autoload !== false) loadBaseMap(baseUrl).catch(error => console.error(error));

  return { loadBaseMap, setEvents, focusEvent, focusChinaOverview, setRouteThrough, setCamera, resize, destroy };
}

function polylineLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  }
  return total;
}

function cutPolyline(points, fraction) {
  if (points.length < 2 || fraction >= 1) return points;
  if (fraction <= 0) return [];
  const total = polylineLength(points);
  const target = total * fraction;
  const out = [points[0]];
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const segment = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    if (walked + segment >= target) {
      const t = segment === 0 ? 0 : (target - walked) / segment;
      out.push([
        points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t,
        points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t,
      ]);
      break;
    }
    out.push(points[i]);
    walked += segment;
  }
  return out;
}

function clipPolylineParts(parts, fraction) {
  if (fraction >= 1) return parts;
  if (fraction <= 0) return [];
  const lengths = parts.map(polylineLength);
  let remaining = lengths.reduce((sum, value) => sum + value, 0) * fraction;
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    if (remaining <= 0) break;
    if (remaining >= lengths[i]) {
      out.push(parts[i]);
      remaining -= lengths[i];
    } else {
      out.push(cutPolyline(parts[i], lengths[i] > 0 ? remaining / lengths[i] : 0));
      remaining = 0;
    }
  }
  return out.filter(item => item.length >= 2);
}

function wrapDelta(delta) {
  const value = delta % 360;
  if (value > 180) return value - 360;
  if (value < -180) return value + 360;
  return value;
}