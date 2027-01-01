import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { cameraViewBox, createAtlasMap, geometryToPath, projectMercator, projectSvg, sliceRoute, traceRoute } from '../atlas-map.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const assetPath = join(root, 'assets/world-110m.json');
const MAX_BYTES = 300 * 1024;
const route = {
  mode: 'route',
  waypoints: [
    { name: '伦敦', coord: [-0.13, 51.51], kind: 'stop' },
    { name: '美国（示意）', coord: [-98, 39], kind: 'passage' },
    { name: '澳门', coord: [113.54, 22.2], kind: 'stop' },
    { name: '广州', coord: [113.26, 23.13], kind: 'stop' },
    { name: '马六甲', coord: [102.25, 2.19], kind: 'extension', caption: '后续延伸：马六甲印经' },
  ],
};

function walkRings(geometry, visit) {
  if (!geometry) return;
  if (geometry.type === 'Polygon') geometry.coordinates.forEach(visit);
  else if (geometry.type === 'MultiPolygon') geometry.coordinates.forEach(poly => poly.forEach(visit));
  else throw new Error(`不支持的几何类型 ${geometry.type}`);
}

test('世界底图是未投影的 Natural Earth 1:110m GeoJSON，体积不超过 300 KB', () => {
  const bytes = statSync(assetPath).size;
  assert.ok(bytes <= MAX_BYTES, `体积 ${bytes} 超过 ${MAX_BYTES}`);
  const geo = JSON.parse(readFileSync(assetPath, 'utf8'));
  assert.equal(geo.type, 'FeatureCollection');
  assert.match(`${geo.attribution} ${geo.source}`, /Public Domain/);
  assert.match(`${geo.attribution} ${geo.source}`, /Natural Earth/);
  assert.match(`${geo.attribution} ${geo.source}`, /1:110m/);
  assert.match(geo.source, /WGS84/);
  assert.match(geo.source, /not projected/);
  assert.ok(Array.isArray(geo.features) && geo.features.length > 0);

  let points = 0;
  const seen = { china: false, europe: false, americas: false, africa: false };
  for (const feature of geo.features) {
    assert.equal(feature.type, 'Feature');
    walkRings(feature.geometry, ring => {
      assert.ok(ring.length >= 4, '多边形环至少 4 个点');
      const [first, last] = [ring[0], ring[ring.length - 1]];
      assert.deepEqual(first, last);
      for (let i = 0; i < ring.length; i++) {
        const [lng, lat] = ring[i];
        assert.ok(Number.isFinite(lng) && Number.isFinite(lat));
        assert.ok(lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90, `${lng},${lat}`);
        points += 1;
        if (lng >= 100 && lng <= 125 && lat >= 20 && lat <= 45) seen.china = true;
        if (lng >= -10 && lng <= 30 && lat >= 40 && lat <= 60) seen.europe = true;
        if (lng >= -125 && lng <= -70 && lat >= 25 && lat <= 50) seen.americas = true;
        if (lng >= -10 && lng <= 40 && lat >= -30 && lat <= 15) seen.africa = true;
      }
    });
  }
  assert.ok(points > 1000, '陆地顶点太少，不像 Natural Earth 陆地');
  assert.deepEqual(seen, { china: true, europe: true, americas: true, africa: true });
});

test('Web Mercator 投影：赤道与 45° 用已知值，高纬仍有限', () => {
  const origin = projectMercator(0, 0);
  assert.ok(Math.abs(origin[0]) < 1e-9 && Math.abs(origin[1]) < 1e-9);
  const [lng, y45] = projectMercator(113.26, 45);
  assert.equal(lng, 113.26);
  assert.ok(Math.abs(y45 - 50.498479) < 0.001, y45);
  const south = projectMercator(-0.13, -45);
  assert.ok(Math.abs(south[1] + 50.498479) < 0.001);
  const polar = projectMercator(0, 89);
  assert.ok(Number.isFinite(polar[1]) && polar[1] < 400);
});

test('镜头 viewBox 按 zoom 对半缩小，中心落在视口中央', () => {
  const world = cameraViewBox({ center: [0, 0], zoom: 1 }, 2);
  assert.equal(world.width, 360);
  assert.equal(world.height, 180);
  assert.equal(world.x, -180);
  assert.equal(world.y, -90);

  const city = cameraViewBox({ center: [113.4, 22.7], zoom: 12 }, 1);
  assert.ok(Math.abs(city.width - 360 / 2048) < 1e-9);
  const [cx, cy] = projectSvg(113.4, 22.7);
  assert.ok(Math.abs(city.x + city.width / 2 - cx) < 1e-6);
  assert.ok(Math.abs(city.y + city.height / 2 - cy) < 1e-6);
  assert.equal(cameraViewBox({ center: [0, 0], zoom: 0 }, 1).width, 360);
  assert.equal(cameraViewBox({ center: [0, 0], zoom: 99 }, 1).width, 360 / 2048);
});

test('through 只揭示到该站及之前路段，延伸段单独成类', () => {
  const first = sliceRoute(route.waypoints, 0);
  assert.equal(first.through, 0);
  assert.deepEqual(first.waypoints.map(item => item.name), ['伦敦']);
  assert.equal(first.segments.length, 0);

  const passage = sliceRoute(route.waypoints, 1);
  assert.equal(passage.segments.length, 1);
  assert.equal(passage.segments[0].kind, 'passage');
  assert.equal(passage.segments[0].to.name, '美国（示意）');

  const beforeExtension = sliceRoute(route.waypoints, 3);
  assert.equal(beforeExtension.waypoints.length, 4);
  assert.ok(beforeExtension.segments.every(segment => segment.kind !== 'extension'));

  const full = sliceRoute(route.waypoints, 99);
  assert.equal(full.through, 4);
  assert.equal(full.segments.at(-1).kind, 'extension');
  assert.equal(full.segments.at(-1).to.name, '马六甲');
});

function renderMap(t, camera) {
  function element() {
    return {
      children: [],
      setAttribute(name, value) { this[name] = value; },
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren() { this.children = []; },
      getBoundingClientRect() { return { width: 390, height: 354 }; },
    };
  }
  const container = element();
  globalThis.document = { createElement: element, createElementNS: element, getElementById: () => ({}) };
  t.after(() => { delete globalThis.document; });
  const map = createAtlasMap(container, { autoload: false, camera });
  const overlay = container.children[0].children.find(node => node.class === 'atlas-map-overlay');
  return { map, overlay };
}

test('太平洋镜头同时显示美国和澳门，反经线两侧航段在画面内接续', t => {
  const { map, overlay } = renderMap(t, { center: [-172.23, 30.6], zoom: 1.25 });
  map.setEvents([{ geo: { mode: 'route', waypoints: route.waypoints.slice(1, 3) } }]);
  const markers = overlay.children.filter(node => node.class.startsWith('atlas-marker'));
  assert.equal(markers.length, 2);
  for (const marker of markers) {
    const x = Number(marker.transform.match(/translate\((\S+)/)[1]);
    assert.ok(x > 0 && x < 390, marker.transform);
  }
  const lines = overlay.children.filter(node => node.class.startsWith('atlas-route'));
  assert.equal(lines[0].points.split(' ').at(-1), lines[1].points.split(' ')[0]);
});

test('窄屏相邻站点分侧标注，广州和澳门的地名不叠写', t => {
  const { map, overlay } = renderMap(t, { center: [108, 13], zoom: 3.4 });
  map.setEvents([{ geo: route }]);
  const labels = overlay.children.flatMap(node => node.children).filter(node => node.class === 'atlas-label');
  const canton = labels.find(node => node.textContent === '广州');
  const macau = labels.find(node => node.textContent === '澳门');
  assert.equal(canton['text-anchor'], 'end');
  assert.ok(Number(canton.x) < 0 && Number(macau.x) > 0);
});

test('马六甲 SVG 延伸副标与窄屏隐藏的地图浮层使用独立样式', t => {
  const { map, overlay } = renderMap(t, { center: [108, 13], zoom: 4 });
  map.setEvents([{ geo: route }]);
  const marker = overlay.children.find(node => node.class === 'atlas-marker extension');
  const caption = marker.children.find(node => node.textContent === '后续延伸：马六甲印经');
  assert.equal(caption.class, 'atlas-marker-caption');
  assert.match(readFileSync(join(root, 'atlas-map.css'), 'utf8'), /\.atlas-marker-caption\b/);
  assert.doesNotMatch(readFileSync(join(root, 'atlas.css'), 'utf8'), /\.atlas-marker-caption\b/);
});

test('跨洋航线在反经线断开，大西洋段不绕到亚洲', () => {
  const pacific = traceRoute([route.waypoints[1], route.waypoints[2]]);
  assert.ok(pacific.length >= 2, '美国到澳门应在反经线处拆开');
  assert.ok(pacific.some(part => part.line.some(coord => coord[0] > 150 || coord[0] < -150)));
  assert.ok(pacific.every(part => part.line.every(coord => coord[0] <= -90 || coord[0] >= 90)));
  const atlantic = traceRoute([route.waypoints[0], route.waypoints[1]]);
  assert.equal(atlantic.length, 1);
  assert.ok(atlantic[0].line.every(coord => coord[0] <= 5 && coord[0] >= -110));
  for (const part of traceRoute(route.waypoints)) {
    for (let i = 1; i < part.line.length; i++) {
      assert.ok(Math.abs(part.line[i][0] - part.line[i - 1][0]) <= 180);
    }
  }
});

test('底图路径裁掉极地并避开反经线横穿', () => {
  const geo = JSON.parse(readFileSync(assetPath, 'utf8'));
  const d = geo.features.map(feature => geometryToPath(feature.geometry)).join('');
  assert.ok(d.length > 1000);
  assert.equal(d.includes('NaN'), false);
  let prev = null;
  let longJump = 0;
  for (const match of d.matchAll(/[ML](-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g)) {
    const point = [Number(match[1]), Number(match[2])];
    if (match[0][0] === 'L' && prev && Math.abs(point[0] - prev[0]) > 180) longJump += 1;
    prev = point;
  }
  assert.equal(longJump, 0);
});

test('构建把世界底图、地图模块和视图开关复制进 dist', t => {
  const dir = mkdtempSync(join(tmpdir(), 'atlas-map-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ['scripts', 'content', 'assets', 'index.html', 'timeline.css', 'timeline.js', 'atlas-map.css', 'atlas-map.js', 'atlas.css', 'atlas.js', 'article.js', 'site.js', 'view-switch.js', 'site.json', 'places.json']) {
    cpSync(join(root, name), join(dir, name), { recursive: true });
  }
  const result = spawnSync(process.execPath, ['scripts/build.js'], { cwd: dir, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(dir, 'dist/view-switch.js'), 'utf8'), readFileSync(join(root, 'view-switch.js'), 'utf8'));
  assert.equal(readFileSync(join(dir, 'dist/atlas-map.js'), 'utf8'), readFileSync(join(root, 'atlas-map.js'), 'utf8'));
  assert.equal(readFileSync(join(dir, 'dist/atlas-map.css'), 'utf8'), readFileSync(join(root, 'atlas-map.css'), 'utf8'));
  assert.equal(readFileSync(join(dir, 'dist/assets/world-110m.json'), 'utf8'), readFileSync(assetPath, 'utf8'));
  assert.equal(statSync(join(dir, 'dist/assets/world-110m.json')).size, statSync(assetPath).size);
});