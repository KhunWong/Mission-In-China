import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTimelineManifest, createPlaceIndex } from '../scripts/catalog.js';
import {
  clampActIndex,
  createActState,
  eventKey,
  selectActEvent,
  setActEventIndex,
  stepActEvent,
} from '../atlas.js';
import { parseArticleHash } from '../article.js';

const slug = '1807-morrison-canton';
const path = `content/church/${slug}/index.md`;
const markdown = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const placeIndex = createPlaceIndex(JSON.parse(readFileSync(new URL('../places.json', import.meta.url), 'utf8')));
const result = buildTimelineManifest({ entries: [{ collection: 'church', slug, path, markdown }], placeIndex });
assert.equal(result.ok, true, result.errors?.join('\n'));
const morrisonGeo = result.manifest.events[0].geo;
const morrisonBody = markdown.split('\n---\n')[1];
const ACT_COUNT = morrisonGeo.acts.length;
const MORRISON = 'church/1807-morrison-canton';
const OTHER = 'church/1294-franciscans-dadu';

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

test('1807 正文与五幕行程一致：不虚构抵美月份或港口，1823 马六甲标为后续延伸', () => {
  const geoText = JSON.stringify(morrisonGeo);
  for (const text of [geoText, morrisonBody]) {
    assert.doesNotMatch(text, /2 月抵美|二月|波士顿|纽约|费城|巴尔的摩|查尔斯顿/);
    for (const fact of ['1807 年 1 月', '取道美国', '5 月 12 日', '三叉戟号', '113 天', '9 月 4 日', '十三行区', '1823 年', '米怜', '马六甲']) {
      assert.ok(text.includes(fact), '缺少正文事实：' + fact);
    }
  }
  const { acts, waypoints, note } = morrisonGeo;
  assert.deepEqual(acts.map(act => act.through), [0, 1, 2, 3, 4]);
  assert.deepEqual(acts.map(act => act.title), ['伦敦按立', '取道美国转船（示意）', '抵达澳门', '进入广州十三行区', '后续延伸：马六甲印经']);
  assert.deepEqual(waypoints.map(point => point.kind), ['stop', 'passage', 'stop', 'stop', 'extension']);
  assert.equal(waypoints[1].name, '美国（示意）');
  assert.equal(waypoints[4].name, '马六甲');
  assert.equal(waypoints[4].caption, '后续延伸：马六甲印经');
  assert.match(acts[4].caption, /1823 年.*米怜.*马六甲/);
  assert.match(note, /后续延伸.*不属于主行程/);
});
