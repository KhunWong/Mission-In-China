import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  clampActIndex,
  createActState,
  eventKey,
  selectActEvent,
  setActEventIndex,
  stepActEvent,
} from '../atlas.js';
import { parseArticleHash } from '../article.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const morrisonGeo = JSON.parse(readFileSync(join(root, 'content/church/1807-morrison-canton/geo.json'), 'utf8'));
const morrisonBody = readFileSync(join(root, 'content/church/1807-morrison-canton/index.md'), 'utf8');
const ACT_COUNT = morrisonGeo.acts.length;
const MORRISON = 'church/1807-morrison-canton';
const OTHER = 'church/635-jingjiao-changan';

test('幕索引边界钳制：越界、负数、非数字与空幕表都落到合法范围', () => {
  assert.equal(clampActIndex(-1, 5), 0);
  assert.equal(clampActIndex(0, 5), 0);
  assert.equal(clampActIndex(4, 5), 4);
  assert.equal(clampActIndex(99, 5), 4);
  assert.equal(clampActIndex('2', 5), 2);
  assert.equal(clampActIndex(NaN, 5), 0);
  assert.equal(clampActIndex(2, 0), 0);
  assert.equal(clampActIndex(2, -3), 0);
});

test('步进在首尾停住，不越过第一幕与最后一幕', () => {
  let state = { key: MORRISON, index: 0 };
  assert.deepEqual(stepActEvent(state, -1, ACT_COUNT), { key: MORRISON, index: 0 });
  state = stepActEvent(state, 1, ACT_COUNT);
  assert.equal(state.index, 1);
  state = stepActEvent(state, 10, ACT_COUNT);
  assert.equal(state.index, ACT_COUNT - 1);
  assert.deepEqual(stepActEvent(state, 1, ACT_COUNT), { key: MORRISON, index: ACT_COUNT - 1 });
  assert.deepEqual(stepActEvent(state, NaN, ACT_COUNT), { key: MORRISON, index: ACT_COUNT - 1 });
});

test('同一事件保留幕进度；切换到其他事件再切回重置到第 1 幕', () => {
  let state = createActState();
  state = selectActEvent(state, MORRISON, ACT_COUNT);
  assert.deepEqual(state, { key: MORRISON, index: 0 });

  state = setActEventIndex(state, MORRISON, 2, ACT_COUNT);
  assert.deepEqual(state, { key: MORRISON, index: 2 });

  // 打开/关闭文章弹层返回同一事件：保留第 3 幕。
  state = selectActEvent(state, MORRISON, ACT_COUNT);
  assert.deepEqual(state, { key: MORRISON, index: 2 });
  state = setActEventIndex(state, MORRISON, state.index, ACT_COUNT);
  assert.deepEqual(state, { key: MORRISON, index: 2 });

  // 切到无 geo/其他事件再切回 1807：可预测地重置到第 1 幕。
  state = selectActEvent(state, OTHER, 0);
  assert.deepEqual(state, { key: OTHER, index: 0 });
  state = selectActEvent(state, MORRISON, ACT_COUNT);
  assert.deepEqual(state, { key: MORRISON, index: 0 });

  // 显式请求某幕时仅首次定位使用，仍受边界钳制。
  state = selectActEvent({ key: OTHER, index: 0 }, MORRISON, ACT_COUNT, 99);
  assert.deepEqual(state, { key: MORRISON, index: ACT_COUNT - 1 });
});

test('文章永久链接解析与弹层关闭保态流程', () => {
  assert.deepEqual(parseArticleHash('#/church/1807-morrison-canton'), {
    collection: 'church',
    slug: '1807-morrison-canton',
  });
  assert.equal(parseArticleHash('#/'), null);
  assert.equal(parseArticleHash('#/unknown/1807-morrison-canton'), null);

  // 直达 1807 链接 → 打开弹层 → 关闭：背景仍停在 1807。
  const parsed = parseArticleHash('#/church/1807-morrison-canton');
  let state = createActState();
  state = selectActEvent(state, parsed.collection + '/' + parsed.slug, ACT_COUNT);
  state = setActEventIndex(state, MORRISON, 4, ACT_COUNT);
  state = selectActEvent(state, MORRISON, ACT_COUNT);
  assert.deepEqual(state, { key: MORRISON, index: 4 });

  // 浏览器后退到 #/ 关闭弹层，不选其他事件，幕进度不变。
  assert.equal(parseArticleHash('#/'), null);
  assert.deepEqual(state, { key: MORRISON, index: 4 });
});

test('eventKey 对缺失事件安全', () => {
  assert.equal(eventKey({ collection: 'church', slug: '1807-morrison-canton' }), MORRISON);
  assert.equal(eventKey(null), '');
});

test('1807 geo.json 文案与正文一致：不虚构抵美月份或港口，1823 马六甲标为后续延伸', () => {
  const geoText = JSON.stringify(morrisonGeo);
  assert.equal(geoText.includes('2 月抵美'), false);
  assert.equal(geoText.includes('二月'), false);
  assert.equal(geoText.includes('波士顿'), false);
  assert.equal(geoText.includes('纽约'), false);
  assert.equal(geoText.includes('费城'), false);
  assert.equal(geoText.includes('巴尔的摩'), false);
  assert.equal(geoText.includes('查尔斯顿'), false);
  assert.equal(geoText.includes('三叉戟号'), true);
  for (const fact of ['1807 年 1 月', '5 月 12 日', '113 天', '9 月 4 日', '十三行区', '1823 年', '米怜']) {
    assert.equal(geoText.includes(fact), true, 'geo.json 缺少正文事实：' + fact);
  }
  const extension = morrisonGeo.waypoints.find(item => item.kind === 'extension');
  assert.equal(extension.name, '马六甲');
  assert.match(extension.caption, /后续延伸/);
  assert.match(morrisonGeo.note, /马六甲是后续印经地/);

  // 正文里同样没有「2 月抵美」这类虚构表述，且「取道美国」不指具体港口。
  assert.equal(morrisonBody.includes('2 月抵美'), false);

  const throughs = morrisonGeo.acts.map(act => act.through);
  assert.equal(throughs.length, ACT_COUNT);
  for (let i = 0; i < throughs.length; i++) {
    assert.ok(throughs[i] >= 0 && throughs[i] < morrisonGeo.waypoints.length);
    if (i > 0) assert.ok(throughs[i] >= throughs[i - 1], 'through 必须单调不减');
    assert.equal(typeof morrisonGeo.acts[i].title, 'string');
    assert.ok(morrisonGeo.acts[i].title.length > 0);
  }
  assert.equal(morrisonGeo.waypoints[throughs.at(-1)].kind, 'extension');
});