import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTimelineManifest, createPlaceIndex } from '../scripts/catalog.js';

const siteMeta = {
  title: '福音入华',
  startYear: 618,
  endYear: 2025,
  initialYear: 1807,
  pixelsPerYear: 8,
};

function markdown(fields, body = '') {
  const lines = Object.entries(fields).map(([key, value]) => `${key}: ${value}`);
  return `---\n${lines.join('\n')}\n---\n${body}`;
}

function entry(collection, slug, fields, body = '') {
  return {
    collection,
    slug,
    path: `content/${collection}/${slug}/index.md`,
    markdown: markdown(fields, body),
  };
}

test('合法的 china / church 记录进入清单，category 原样采用，清单按年份排序', () => {
  const result = buildTimelineManifest({
    siteMeta,
    entries: [
      entry('church', '1807-morrison-canton', {
        title: '马礼逊抵达广州',
        year: '1807',
        description: 'Robert Morrison 抵达广州，成为第一位来华的新教传教士。',
        category: '天主教',
      }),
      entry('china', '618-tang-founded', {
        title: '唐朝建立',
        year: '618',
        description: '李渊建立唐朝，中国进入开放繁盛的时代。',
        category: '隋唐史',
      }),
    ],
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.manifest.meta, siteMeta);
  assert.deepEqual(
    result.manifest.events.map((event) => event.slug),
    ['618-tang-founded', '1807-morrison-canton'],
  );

  const [china, church] = result.manifest.events;
  assert.deepEqual(china, {
    slug: '618-tang-founded',
    collection: 'china',
    year: 618,
    title: '唐朝建立',
    description: '李渊建立唐朝，中国进入开放繁盛的时代。',
    category: '隋唐史',
    side: 'top',
    path: 'content/china/618-tang-founded/index.md',
    hasBody: false,
  });
  assert.equal(church.category, '天主教');
  assert.equal(church.side, 'bottom');
  assert.equal(church.year, 1807);
});

test('多写字段、缺 category 时构建失败', () => {
  const result = buildTimelineManifest({
    siteMeta,
    entries: [
      entry('china', '618-tang-founded', {
        title: '唐朝建立',
        year: '618',
        description: '李渊建立唐朝。',
      }),
      entry('church', '1865-taylor-cim', {
        title: '戴德生创立内地会',
        year: '1865',
        description: 'James Hudson Taylor 创立 China Inland Mission。',
        category: '新教历史',
        mission: 'CIM',
      }),
    ],
  });

  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 2);
  assert.ok(result.errors.every((message) => typeof message === 'string' && message.length > 0));
  assert.ok(result.errors.some((message) => message.includes('china/618-tang-founded') && message.includes('category')));
  assert.ok(result.errors.some((message) => message.includes('church/1865-taylor-cim') && message.includes('mission')));
});

test('缺必填项、非法 slug 时构建失败', () => {
  const result = buildTimelineManifest({
    siteMeta,
    entries: [
      entry('church', '1807-morrison-canton', {
        title: '马礼逊抵达广州',
        year: '1807',
        category: '新教历史',
      }),
      entry('china', '960-song-founded', {
        title: '宋朝建立',
        description: '赵匡胤建立宋朝。',
        category: '中国历史',
      }),
      entry('china', '1840-Opium War', {
        title: '鸦片战争',
        year: '1840',
        description: '第一次鸦片战争爆发。',
        category: '中国历史',
      }),
    ],
  });

  assert.equal(result.ok, false);
  assert.equal(result.errors.length, 3);
  assert.ok(result.errors.some((message) => message.includes('church/1807-morrison-canton') && message.includes('description')));
  assert.ok(result.errors.some((message) => message.includes('china/960-song-founded') && message.includes('year')));
  assert.ok(result.errors.some((message) => message.includes('china/1840-Opium War') && message.includes('slug')));
});

test('没有文章文件的目录不进清单；无正文 hasBody 为假，有正文为真', () => {
  const withBody = entry('church', '1807-morrison-canton', {
    title: '马礼逊抵达广州',
    year: '1807',
    description: 'Robert Morrison 抵达广州。',
    category: '新教历史',
  }, '\n1807 年，马礼逊抵达广州。\n');
  const withoutFile = {
    collection: 'china',
    slug: '1912-republic',
    path: 'content/china/1912-republic/index.md',
    markdown: null,
  };
  const frontmatterOnly = entry('china', '618-tang-founded', {
    title: '唐朝建立',
    year: '618',
    description: '李渊建立唐朝。',
    category: '中国历史',
  });

  const result = buildTimelineManifest({ siteMeta, entries: [withBody, withoutFile, frontmatterOnly] });

  assert.equal(result.ok, true);
  assert.deepEqual(
    result.manifest.events.map((event) => `${event.slug}:${event.hasBody}`),
    ['618-tang-founded:false', '1807-morrison-canton:true'],
  );
});

test('地名索引自动补齐行政后缀，完整地名和别名均指向原词条', () => {
  const province = { name: '广东', coord: [113.5, 23.5], zoom: 5 };
  const city = { name: '广州', coord: [113.26, 23.13], aliases: ['羊城'] };
  const prefecture = { name: '大理', coord: [100.27, 25.61], suffix: '白族自治州' };
  const index = createPlaceIndex({ provinces: [province], prefectures: [city, prefecture] });
  assert.deepEqual(index.get('广东省'), province);
  assert.deepEqual(index.get('广州市'), city);
  assert.deepEqual(index.get('羊城'), city);
  assert.deepEqual(index.get('大理白族自治州'), prefecture);
  assert.equal(index.get('广东市'), undefined);
});

test('地名索引拒绝非法坐标、缩放、空名称及主名、别名或行政全称冲突', () => {
  const place = { name: '西安', aliases: ['长安'], coord: [108.94, 34.26] };
  for (const coord of [null, [], [1], [1, 2, 3], ['1', 2], [NaN, 30], [0, Infinity], [-181, 0], [181, 0], [0, 91], [0, -91]]) {
    assert.throws(() => createPlaceIndex({ prefectures: [{ ...place, coord }] }), /西安.*坐标/);
  }
  for (const zoom of ['2', 0, 13, NaN]) {
    assert.throws(() => createPlaceIndex({ prefectures: [{ ...place, zoom }] }), /zoom/);
  }
  for (const fields of [{ name: ' ' }, { aliases: '长安' }, { aliases: [''] }, { aliases: ['长安', '长安'] }, { suffix: 1 }]) {
    assert.throws(() => createPlaceIndex({ prefectures: [{ ...place, ...fields }] }), /places.json/);
  }
  for (const name of ['西安', '西安市', '长安']) {
    const other = { name: '其他', aliases: [name], coord: [1, 2] };
    assert.throws(() => createPlaceIndex({ prefectures: [place], localities: [other] }), /重复/);
    assert.throws(() => createPlaceIndex({ prefectures: [place, { ...other, name, aliases: [] }] }), /重复/);
  }
});

function buildWithGeo(geoJson) {
  const record = entry('church', '635-jingjiao-changan', {
    title: '景教传入长安', year: '635', description: '景教传入唐代中国。', category: '基督教在华',
  });
  return buildTimelineManifest({ siteMeta, entries: [{ ...record, geoJson }] });
}

const point = { mode: 'point', place: '长安', coord: [108.94, 34.26] };

const placeIndex = createPlaceIndex({
  prefectures: [{ name: '西安', aliases: ['长安'], coord: point.coord }, { name: '广州', coord: [113.26, 23.13] }],
  countries: [{ name: '美国', coord: [-98, 39], zoom: 3 }],
});

function buildAt(location, geoJson) {
  const record = entry('church', '635-jingjiao-changan', {
    title: '景教传入长安', year: '635', description: '景教传入唐代中国。', category: '基督教在华', location,
  });
  return buildTimelineManifest({ siteMeta, placeIndex, entries: [{ ...record, geoJson }] });
}

test('location 生成单点，保留作者写的古名或行政全称，仅在词条指定缩放时设置镜头', () => {
  const result = buildAt('长安');
  assert.equal(result.ok, true);
  assert.deepEqual(result.manifest.events[0].geo, {
    ...point, note: '坐标为近似示意。', sourceBasis: '依据事件记录地点「长安」按内置地名词典标注。',
  });
  const city = buildAt('广州市').manifest.events[0].geo;
  assert.equal(city.place, '广州市');
  assert.deepEqual(city.coord, [113.26, 23.13]);
  assert.deepEqual(buildAt('美国').manifest.events[0].geo.camera, { center: [-98, 39], zoom: 3 });
});

test('留空的 location 和省略一样，不增加清单字段', () => {
  const record = entry('church', '635-jingjiao-changan', {
    title: '景教传入长安', year: '635', description: '景教传入唐代中国。', category: '基督教在华',
  });
  const original = buildTimelineManifest({ siteMeta, entries: [record] });
  for (const line of ['location:', 'location: ', 'location: "  "']) {
    const markdown = record.markdown.replace('\n---', `\n${line}\n---`);
    assert.deepEqual(buildTimelineManifest({ siteMeta, placeIndex, entries: [{ ...record, markdown }] }), original);
  }
});

test('geo.json 覆盖 location，但两者仍须各自通过校验', () => {
  const override = JSON.stringify(point);
  assert.deepEqual(buildAt('广州', override).manifest.events[0].geo, point);
  for (const geo of [undefined, override]) {
    assert.deepEqual(buildAt('长按', geo), {
      ok: false, errors: ['church/635-jingjiao-changan: 未找到地点「长按」，请检查地名拼写或在 places.json 中补充该地点'],
    });
  }
  assert.deepEqual(buildAt('长安', '{'), {
    ok: false, errors: ['church/635-jingjiao-changan: geo.json 不是合法 JSON'],
  });
});

test('point 的经纬度、注记、依据与镜头原样进入清单', () => {
  const geo = {
    ...point,
    note: '坐标为近似示意。',
    sourceBasis: '事件标题指明长安。',
    camera: { center: [109, 34], zoom: 3.5 },
  };
  const result = buildWithGeo(JSON.stringify(geo));
  assert.equal(result.ok, true);
  assert.deepEqual(result.manifest.events[0].geo, geo);
});

test('geo.json 非法 JSON、非对象、缺失或未知 mode 均返回带事件路径的错误', () => {
  for (const text of ['', '{']) {
    assert.deepEqual(buildWithGeo(text), {
      ok: false, errors: ['church/635-jingjiao-changan: geo.json 不是合法 JSON'],
    });
  }
  for (const text of ['null', '[]', '{}', '{"mode":"city"}']) {
    assert.deepEqual(buildWithGeo(text), {
      ok: false, errors: ['church/635-jingjiao-changan: geo.json 的 mode 必须是 point / region / route'],
    });
  }
});

function assertGeoError(geo, field) {
  const text = JSON.stringify(geo);
  const result = buildWithGeo(text);
  assert.equal(result.ok, false, text);
  assert.ok(result.errors.some(message => message.startsWith('church/635-jingjiao-changan: geo.json')
    && message.includes(field)), `${text}: ${result.errors}`);
}

test('point 严格校验非空地名、[lng, lat]、公共字段和镜头，不接受其他字段', () => {
  for (const coord of [[181, 0], [-181, 0], [0, 91], [0, -91], ['1', 2], [1], [1, 2, 3], null, undefined]) {
    assert.deepEqual(buildWithGeo(JSON.stringify({ ...point, coord })), {
      ok: false, errors: ['church/635-jingjiao-changan: geo.json 坐标必须是合法的 [lng, lat]'],
    });
  }
  for (const [fields, field] of [
    [{ place: undefined }, 'place'], [{ place: '  ' }, 'place'], [{ place: 42 }, 'place'],
    [{ note: null }, 'note'], [{ sourceBasis: [] }, 'sourceBasis'],
    [{ camera: null }, 'camera'], [{ camera: { zoom: 1 } }, '[lng, lat]'],
    [{ camera: { center: [0, 91], zoom: 1 } }, '[lng, lat]'],
    [{ camera: { center: [0, 0], zoom: 1, tilt: 2 } }, 'tilt'],
    [{ bbox: [0, 0, 1, 1] }, 'bbox'], [{ typo: true }, 'typo'],
  ]) {
    assertGeoError({ ...point, ...fields }, field);
  }
  for (const zoom of [0, 13, '2', undefined]) {
    assertGeoError({ ...point, camera: { center: [0, 0], zoom } }, 'zoom');
  }
});

test('region 保留合法边界，拒绝空标签、越界、倒置或退化的 bbox', () => {
  const region = { mode: 'region', label: '全球', bbox: [-180, -90, 180, 90] };
  const result = buildWithGeo(JSON.stringify(region));
  assert.equal(result.ok, true);
  assert.deepEqual(result.manifest.events[0].geo, region);
  assertGeoError({ ...region, label: ' ' }, 'label');
  for (const bbox of [undefined, [0, 1], [0, 1, 2, 3, 4], ['0', 1, 2, 3], [-181, 0, 1, 1],
    [0, 0, 1, 91], [2, 0, 1, 1], [0, 2, 1, 1], [1, 0, 1, 1], [0, 1, 1, 1]]) {
    assertGeoError({ ...region, bbox }, 'bbox');
  }
});

const start = { name: '起点', coord: [-180, -90] };
const passage = { name: '中转', coord: [180, 90], kind: 'passage', caption: '示意' };
const route = { mode: 'route', waypoints: [start, passage] };

test('route 至少两站，校验每站的字段，只有省略 kind 时才默认 stop', () => {
  const result = buildWithGeo(JSON.stringify(route));
  assert.equal(result.ok, true);
  assert.deepEqual(result.manifest.events[0].geo, {
    mode: 'route', waypoints: [{ ...start, kind: 'stop' }, passage],
  });
  for (const waypoints of [undefined, {}, [], [start], [start, null]]) {
    assertGeoError({ ...route, waypoints }, 'waypoints');
  }
  for (const [fields, field] of [
    [{ name: undefined }, 'name'], [{ name: ' ' }, 'name'], [{ coord: [91, 180] }, '[lng, lat]'],
    [{ kind: 'transfer' }, 'kind'], [{ kind: null }, 'kind'], [{ caption: 1 }, 'caption'], [{ extra: '' }, 'extra'],
  ]) {
    assertGeoError({ ...route, waypoints: [start, { ...passage, ...fields }] }, field);
  }
});

test('route 分幕保留说明和镜头，through 是从 0 起、允许相等但不能回退的站点索引', () => {
  const first = { title: '出发', through: 0, camera: { center: [1, 2], zoom: 1 } };
  const last = { title: '后续延伸', through: 1, caption: '印经', camera: { center: [3, 4], zoom: 12 } };
  const geo = {
    mode: 'route',
    waypoints: [{ ...start, kind: 'stop' }, { name: '延伸', coord: [3, 4], kind: 'extension' }],
    acts: [first, { title: '回望', through: 0 }, last],
  };
  const result = buildWithGeo(JSON.stringify(geo));
  assert.equal(result.ok, true);
  assert.deepEqual(result.manifest.events[0].geo, geo);
  for (const acts of [null, {}, [], [null]]) assertGeoError({ ...route, acts }, 'acts');
  for (const through of [undefined, -1, 2, 0.5, '1']) {
    assertGeoError({ ...route, acts: [{ ...first, through }] }, 'through');
  }
  assertGeoError({ ...route, acts: [last, first] }, 'through');
  for (const [fields, field] of [
    [{ title: ' ' }, 'title'], [{ caption: false }, 'caption'], [{ typo: 1 }, 'typo'],
    [{ camera: { center: [181, 0], zoom: 2 } }, '[lng, lat]'],
    [{ camera: { center: [1, 2], zoom: 13 } }, 'zoom'],
    [{ camera: { ...first.camera, tilt: 1 } }, 'tilt'],
  ]) {
    assertGeoError({ ...route, acts: [{ ...first, ...fields }] }, field);
  }
});

// 在副本里运行真实构建，避免改写工作区的内容和 dist/。
function buildFixture(t) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'timeline-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of readdirSync(root)) {
    if (['scripts', 'content'].includes(name) || /\.(html|js|css|json)$/.test(name)) {
      cpSync(join(root, name), join(dir, name), { recursive: true });
    }
  }
  return dir;
}

function runBuild(cwd) {
  return spawnSync(process.execPath, ['scripts/build.js'], { cwd, encoding: 'utf8' });
}

test('构建校验未被引用的词条，非法坐标也会阻止发布', t => {
  const dir = buildFixture(t);
  const file = join(dir, 'places.json');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  data.localities.push({ name: '错位', coord: [0, 91] });
  writeFileSync(file, JSON.stringify(data));
  const result = runBuild(dir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /places\.json.*错位.*坐标/);
});

test('构建汇总多个目录的 geo.json 错误并以非零状态退出', t => {
  const dir = buildFixture(t);
  writeFileSync(join(dir, 'content/church/635-jingjiao-changan/geo.json'), '{');
  writeFileSync(join(dir, 'content/china/1842-nanjing-treaty/geo.json'), '{}');
  const result = runBuild(dir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /church\/635-jingjiao-changan: geo\.json 不是合法 JSON/);
  assert.match(result.stderr, /china\/1842-nanjing-treaty: geo\.json 的 mode 必须是 point \/ region \/ route/);
});

test('构建将根目录 assets/ 及其子目录原样复制到 dist/', t => {
  const dir = buildFixture(t);
  mkdirSync(join(dir, 'assets/maps'), { recursive: true });
  writeFileSync(join(dir, 'assets/maps/world.json'), '{}');
  const result = runBuild(dir);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(dir, 'dist/assets/maps/world.json'), 'utf8'), '{}');
});

test('没有 assets/ 也能构建仓内 23 条事件，只有四个城市和马礼逊行程含 geo', t => {
  const dir = buildFixture(t);
  const result = runBuild(dir);
  assert.equal(result.status, 0, result.stderr);
  const { events } = JSON.parse(readFileSync(join(dir, 'dist/timeline-manifest.json'), 'utf8'));
  assert.equal(events.length, 23);
  const located = events.filter(event => Object.hasOwn(event, 'geo'));
  assert.deepEqual(located.map(({ collection, slug, geo }) => [`${collection}/${slug}`, geo.mode, geo.place]), [
    ['church/635-jingjiao-changan', 'point', '长安'],
    ['church/1294-franciscans-dadu', 'point', '大都'],
    ['church/1600-ricci-beijing', 'point', '北京'],
    ['church/1807-morrison-canton', 'route', undefined],
    ['china/1842-nanjing-treaty', 'point', '南京'],
  ]);
  const unlocated = events.filter(event => !Object.hasOwn(event, 'geo'));
  assert.equal(unlocated.length, 18);
  assert.ok(unlocated.every(event => Object.keys(event).length === 9));
  assert.equal(existsSync(join(dir, 'dist/places.json')), false);
  for (const { path, geo } of located) {
    const place = geo.mode === 'route' ? '广州' : geo.place;
    assert.ok(readFileSync(join(dir, path), 'utf8').includes(`\nlocation: ${place}\n`), path);
    if (geo.mode === 'point') {
      assert.equal(geo.sourceBasis, `依据事件记录地点「${place}」按内置地名词典标注。`);
      assert.equal(existsSync(join(dir, path, '../geo.json')), false);
    }
  }
  assert.deepEqual(located.filter(event => event.geo.mode === 'point').map(event => event.geo.coord), [
    [108.94, 34.26], [116.41, 39.9], [116.41, 39.9], [118.8, 32.06],
  ]);
  const { waypoints, acts } = located.find(event => event.geo.mode === 'route').geo;
  assert.deepEqual(waypoints.map(({ name, kind }) => [name, kind]), [
    ['伦敦', 'stop'], ['取道美国转船（示意）', 'passage'], ['澳门', 'stop'], ['广州', 'stop'], ['马六甲', 'extension'],
  ]);
  assert.deepEqual(acts.map(act => act.through), [0, 1, 2, 3, 4]);
  assert.match(acts.at(-1).title, /后续延伸/);
});
