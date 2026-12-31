import test from 'node:test';
import assert from 'node:assert/strict';
import { nextViewState } from '../view-switch.js';

const ricci = { collection: 'church', slug: '1600-ricci-beijing' };
const nanjing = { collection: 'china', slug: '1842-nanjing-treaty' };

test('图志选中和时间轴聚焦的事件在切换视图后保留', () => {
  const atlas = nextViewState({ view: 'atlas' }, { source: 'atlas', selectedEvent: ricci });
  const timeline = nextViewState(atlas, { view: 'timeline' });
  assert.deepEqual(timeline, { view: 'timeline', selectedEvent: ricci });
  const focused = nextViewState(timeline, { source: 'timeline', selectedEvent: nanjing });
  assert.deepEqual(nextViewState(focused, { view: 'atlas' }), { view: 'atlas', selectedEvent: nanjing });
});

test('隐藏视图的迟到聚焦不能覆盖当前选择', () => {
  const state = { view: 'atlas', selectedEvent: ricci };
  assert.deepEqual(nextViewState(state, { source: 'timeline', selectedEvent: nanjing }), state);
});

test('文章路由优先于背景选择，切换不丢失文章，关闭后仍定位最后阅读的事件', () => {
  const state = { view: 'atlas', selectedEvent: ricci };
  const opened = nextViewState(state, {}, nanjing);
  assert.deepEqual(opened, { view: 'atlas', selectedEvent: nanjing });
  const timeline = nextViewState(opened, { view: 'timeline' }, nanjing);
  assert.deepEqual(timeline, { view: 'timeline', selectedEvent: nanjing });
  assert.deepEqual(nextViewState(timeline, { source: 'timeline', selectedEvent: ricci }, nanjing), timeline);
  assert.deepEqual(nextViewState(timeline, { view: 'atlas' }, null), opened);
});