import test from 'node:test';
import assert from 'node:assert/strict';
import { createArticleController } from '../article.js';
import { bindViewSwitch, nextViewState } from '../view-switch.js';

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

function articleViews(t, view) {
  const panel = { inert: false, hidden: false };
  const body = { dataset: { view }, classList: { add() {}, remove() {} } };
  const close = { focus() { document.activeElement = this; }, blur() { document.activeElement = body; } };
  const article = { hidden: true, querySelector: () => close, contains: node => node === close };
  const trigger = {
    isConnected: true,
    closest: selector => selector.includes('[hidden]') && (panel.hidden || panel.inert) ? panel : null,
    focus() {
      assert.equal(panel.inert, false, '不能在 inert 的面板内恢复焦点');
      assert.equal(panel.hidden, false, '不得聚焦隐藏视图的触发元素');
      document.activeElement = this;
    },
  };
  const tab = { focus() { document.activeElement = this; } };
  const nodes = { article, [view + 'View']: panel };
  globalThis.document = {
    body, activeElement: trigger,
    getElementById: id => nodes[id] ?? {},
    querySelectorAll: () => [],
    querySelector: selector => selector === '.article-close' ? close : tab,
  };
  t.after(() => { delete globalThis.document; });
  const controller = createArticleController({ events: [ricci, nanjing] });
  return { controller, views: bindViewSwitch(controller), trigger, panel, tab };
}

for (const view of ['atlas', 'timeline']) {
  test(`${view} 关闭正文先解除 inert，再把焦点还给触发按钮`, t => {
    const { controller, trigger, panel } = articleViews(t, view);
    controller.openArticle(ricci);
    assert.equal(panel.inert, true);
    controller.hideArticle();
    assert.equal(document.activeElement, trigger);
  });
}

test('原面板已隐藏时，关闭正文不再聚焦旧按钮', t => {
  const { controller, panel, tab } = articleViews(t, 'atlas');
  controller.openArticle(ricci);
  panel.hidden = true;
  controller.hideArticle();
  assert.equal(document.activeElement, tab);
});

test('打开同一事件不重新激活或定位视图，换篇只同步新事件', t => {
  const { controller, views } = articleViews(t, 'atlas');
  const calls = [];
  views.subscribe('atlas', {
    onActivate: event => calls.push(['activate', event]),
    onArticleOpen: event => calls.push(['position', event]),
  });
  views.select('atlas', ricci);
  controller.openArticle(ricci);
  assert.deepEqual(calls, [['activate', null]]);
  controller.openArticle(nanjing);
  assert.deepEqual(calls, [['activate', null], ['position', nanjing]]);
});