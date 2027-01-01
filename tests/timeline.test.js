import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadSite } from '../site.js';

test('旧时间轴从 160px 起排，卡片、刻度、快速定位和中心年份共用画布坐标', async t => {
  const meta = { startYear: 618, endYear: 2025, initialYear: 1807, pixelsPerYear: 8 };
  const events = [{ year: 618, title: '唐朝建立', side: 'top' }];
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: () => ({ meta, events }) }));
  function element() {
    return Object.assign(new EventTarget(), {
      dataset: {}, style: { setProperty() {} }, children: [],
      appendChild(child) { this.children.push(child); },
      querySelector: () => new EventTarget(),
    });
  }
  const viewport = Object.assign(element(), {
    clientWidth: 1200,
    scrollTo({ left }) { this.scrollLeft = left; },
  });
  const nodes = { viewport, canvas: element(), ticks: element(), events: element(), currentYear: {}, article: element() };
  nodes.article.hidden = true;
  const quick = element();
  quick.dataset.year = '700';
  globalThis.window = new EventTarget();
  globalThis.location = { hash: '#/' };
  globalThis.document = Object.assign(new EventTarget(), {
    body: { dataset: { view: 'timeline' } },
    getElementById: id => nodes[id] ?? {},
    createElement: element,
    querySelectorAll: selector => selector === '.quick button' ? [quick] : [],
  });
  t.after(() => {
    delete globalThis.document;
    delete globalThis.location;
    delete globalThis.window;
  });
  await import('../timeline.js');
  await loadSite();
  assert.equal(nodes.ticks.children[0].style.left, '160px');
  assert.equal(nodes.events.children[0].style.left, '160px');
  assert.equal(nodes.canvas.style.width, '11716px');
  assert.equal(viewport.scrollLeft, 9072);
  assert.equal(nodes.currentYear.textContent, 1807);
  quick.dispatchEvent(new Event('click'));
  assert.equal(viewport.scrollLeft, 216);
  viewport.dispatchEvent(new Event('scroll'));
  assert.equal(nodes.currentYear.textContent, 700);
  assert.doesNotMatch(readFileSync(new URL('../timeline.css', import.meta.url), 'utf8'), /#(?:ticks|events)[^{]*\{[^}]*50vw/);
});
