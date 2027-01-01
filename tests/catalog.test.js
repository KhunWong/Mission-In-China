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

const point = { mode: 'point', place: '长安', coord: [108.94, 34.26] };

const placeIndex = createPlaceIndex({
  prefectures: [{ name: '西安', aliases: ['长安'], coord: point.coord }, { name: '广州', coord: [113.26, 23.13] }],
  countries: [{ name: '美国', coord: [-98, 39], zoom: 3 }],
  provinces: [{ name: '澳门', coord: [113.54, 22.2] }],
});

function buildAt(location) {
  const record = entry('church', '635-jingjiao-changan', {
    title: '景教传入长安', year: '635', description: '景教传入唐代中国。', category: '基督教在华', location,
  });
  return buildTimelineManifest({ siteMeta, placeIndex, entries: [record] });
}

function buildRoute(route, location = '') {
  const record = entry('church', '1807-morrison-canton', {
    title: '马礼逊抵达广州', year: '1807', description: '马礼逊来华。', category: '新教历史', location, route,
  });
  return buildTimelineManifest({ siteMeta, placeIndex, entries: [record] });
}

test('单行 route 混用两种箭头，保留古名和示意标记，不生成分幕', () => {
  const result = buildRoute('长安 -> 美国（示意）→ 广州市(延伸)');
  assert.equal(result.ok, true, result.errors?.join('\n'));
  const { geo } = result.manifest.events[0];
  assert.equal(geo.mode, 'route');
  assert.deepEqual(geo.waypoints, [
    { name: '长安', coord: [108.94, 34.26], kind: 'stop' },
    { name: '美国（示意）', coord: [-98, 39], kind: 'passage' },
    { name: '广州市', coord: [113.26, 23.13], kind: 'extension', caption: '后续延伸：广州市' },
  ]);
  assert.equal(Object.hasOwn(geo, 'acts'), false);
  assert.match(geo.note, /示意.*不指具体地点.*后续延伸.*不属于主行程/);
  assert.match(geo.sourceBasis, /地名词典/);
});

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

test('多行 route 只写站名不分幕；任一站写标题或说明即每站一幕', () => {
  const bare = buildRoute('\n  - 长安\n  - 广州');
  assert.equal(bare.ok, true, bare.errors?.join('\n'));
  const geo = bare.manifest.events[0].geo;
  assert.equal(Object.hasOwn(geo, 'acts'), false);
  assert.doesNotMatch(geo.note, /不指具体地点|后续延伸/);
  const result = buildRoute(`
  - 长安
  - 美国(示意) ｜ ｜ 只指国家。
  - 广州（延伸） | 后续延伸：印经`);
  assert.equal(result.ok, true, result.errors?.join('\n'));
  const { waypoints, acts } = result.manifest.events[0].geo;
  assert.deepEqual(waypoints.map(p => p.kind), ['stop', 'passage', 'extension']);
  assert.equal(waypoints[2].caption, '后续延伸：印经');
  assert.deepEqual(acts.map(({ title, through, caption }) => [title, through, caption]), [
    ['长安', 0, undefined], ['美国(示意)', 1, '只指国家。'], ['后续延伸：印经', 2, undefined],
  ]);
  assert.equal(buildRoute('\n  - 长安\n  - 广州 || 抵达').manifest.events[0].geo.acts[1].title, '广州');
});

test('分幕镜头采用起点缩放，随后只框相邻站，跨反经线聚焦太平洋，近邻不过度放大', () => {
  const result = buildRoute(`
  - 美国（示意） | 转船
  - 澳门 | 抵达
  - 广州 | 进城`);
  assert.equal(result.ok, true, result.errors?.join('\n'));
  const [start, pacific, nearby] = result.manifest.events[0].geo.acts.map(act => act.camera);
  assert.deepEqual(start, { center: [-98, 39], zoom: 3 });
  assert.ok(Math.abs(pacific.center[0] + 172.23) < 0.01);
  assert.ok(pacific.center[1] > 22 && pacific.center[1] < 39);
  assert.ok(pacific.zoom >= 1 && pacific.zoom < 2);
  assert.ok(Math.abs(nearby.center[0] - 113.4) < 0.01);
  assert.ok(nearby.zoom > 5 && nearby.zoom <= 6);
  const reverse = buildRoute('\n  - 澳门 | 启程\n  - 美国').manifest.events[0].geo.acts;
  assert.deepEqual(reverse[0].camera, { center: [113.54, 22.2], zoom: 4 });
  assert.ok(Math.abs(reverse[1].camera.center[0] + 172.23) < 0.01);
});

test('location 与 route 互斥，拒绝未知地点、缺站、空地名、过多分段与游离列表行', () => {
  assert.deepEqual(buildAt('长按'), {
    ok: false, errors: ['church/635-jingjiao-changan: 未找到地点「长按」，请检查地名拼写或在 places.json 中补充该地点'],
  });
  assert.match(buildRoute('长安 → 广州', '广州').errors[0], /已填写 route 时无需重复填写 location/);
  for (const [route, error] of [
    ['长安 -> 火星（示意）', /未找到地点「火星」.*places\.json/],
    ['\n  - 长安\n  - 广洲 | 抵达', /未找到地点「广洲」/],
    ['', /至少.*2.*站/], ['长安', /至少.*2.*站/], ['\n  - 广州', /至少.*2.*站/],
    ['广州 → → 长安', /第 2 站.*地名/], ['\n  - 长安\n  - （延伸） | 印经', /第 2 站.*地名/],
    ['\n  - 广州 | 题 | 文 | 多余\n  - 长安', /第 1 站.*3 段/],
    ['长安 -> 广州\n  - 美国', /无法解析/],
  ]) {
    const result = buildRoute(route);
    assert.equal(result.ok, false, route);
    assert.match(result.errors[0], /^church\/1807-morrison-canton:/);
    assert.match(result.errors[0], error);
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

test('构建汇总多个目录的地名和路线错误并以非零状态退出', t => {
  const dir = buildFixture(t);
  for (const [name, field] of [['church/635-jingjiao-changan', 'route: 长安'], ['china/1842-nanjing-treaty', 'location: 南景']]) {
    writeFileSync(join(dir, 'content', name, 'index.md'), `---\ntitle: 示例\nyear: 635\ndescription: 示例\ncategory: 示例\n${field}\n---\n`);
  }
  const result = runBuild(dir);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /church\/635-jingjiao-changan: route.*至少.*2.*站/);
  assert.match(result.stderr, /china\/1842-nanjing-treaty: 未找到地点「南景」/);
});

test('构建将根目录 assets/ 及其子目录原样复制到 dist/', t => {
  const dir = buildFixture(t);
  mkdirSync(join(dir, 'assets/maps'), { recursive: true });
  writeFileSync(join(dir, 'assets/maps/world.json'), '{}');
  const result = runBuild(dir);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(dir, 'dist/assets/maps/world.json'), 'utf8'), '{}');
});

test('真实构建 23 条事件：两轨共 5 条分幕路线、2 个单点、16 条无地点，不发布词典或事件旁文件', t => {
  const dir = buildFixture(t);
  const result = runBuild(dir);
  assert.equal(result.status, 0, result.stderr);
  const { events } = JSON.parse(readFileSync(join(dir, 'dist/timeline-manifest.json'), 'utf8'));
  assert.equal(events.length, 23);
  const unlocated = events.filter(event => !Object.hasOwn(event, 'geo'));
  assert.equal(unlocated.length, 16);
  assert.ok(unlocated.every(event => Object.keys(event).length === 9));
  assert.equal(existsSync(join(dir, 'dist/places.json')), false);
  for (const { path } of events) {
    assert.ok(!readdirSync(join(dir, 'dist', path, '..')).some(file => file.endsWith('.json')), path);
  }
  const points = events.filter(event => event.geo?.mode === 'point');
  assert.deepEqual(points.map(({ year, geo }) => [year, geo.place, geo.coord]), [
    [1294, '大都', [116.41, 39.9]], [1842, '南京', [118.8, 32.06]],
  ]);
  const routes = events.filter(event => event.geo?.mode === 'route');
  assert.deepEqual(routes.map(({ collection, year, geo }) => [collection, year, geo.waypoints.map(p => p.name)]), [
    ['church', 635, ['叙利亚（示意）', '长安']],
    ['church', 1600, ['澳门', '肇庆', '南京', '北京']],
    ['church', 1807, ['伦敦', '美国（示意）', '澳门', '广州', '马六甲']],
    ['china', 1853, ['金田', '广西永安', '武昌', '天京']],
    ['church', 1865, ['布莱顿', '上海', '杭州']],
  ]);
  for (const { geo } of routes) {
    assert.deepEqual(geo.acts.map(act => act.through), geo.waypoints.map((_, i) => i));
    assert.ok(geo.acts.every(act => act.title && act.caption && act.camera.zoom >= 1 && act.camera.zoom <= 6));
  }
  assert.equal(routes[0].geo.waypoints[0].kind, 'passage');
  assert.equal(routes[0].geo.acts[0].camera.zoom, 4.8);
  assert.deepEqual(routes[3].geo.waypoints[1].coord, [110.52, 24.2]);
});
