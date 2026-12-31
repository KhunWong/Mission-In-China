import { loadSite } from './site.js';

(function () {
  'use strict';
  var viewport = document.getElementById('viewport');
  var canvas = document.getElementById('canvas');
  var eventsLayer = document.getElementById('events');
  var ticksLayer = document.getElementById('ticks');
  var controller;
  var data, start, end, px, offset = 160, initialYear = 1807, hasPositioned = false;

  function yearToX(year) {
    return (year - start) * px + offset;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c];
    });
  }

  function eraFor(year) {
    return year < 907 ? '唐朝' : year < 960 ? '五代十国' : year < 1271 ? '宋朝' : year < 1368 ? '元朝' : year < 1644 ? '明朝' : year < 1912 ? '清朝' : year < 1949 ? '中华民国' : '中华人民共和国';
  }

  function assignLanes(items) {
    var ends = [];
    return items.slice().sort(function (a, b) { return a.year - b.year; }).map(function (event) {
      var width = Math.max(190, Math.min(240, event.title.length * 17 + 80));
      var left = yearToX(event.year);
      var lane = 0;
      while (ends[lane] !== undefined && left - ends[lane] < 28) lane++;
      ends[lane] = left + width;
      return { event: event, lane: lane };
    });
  }



  function highlight(event) {
    document.querySelectorAll('.event.active').forEach(function (active) {
      active.classList.remove('active');
    });
    if (!event) return;
    var card = document.querySelector('.event[data-collection="' + event.collection + '"][data-slug="' + event.slug + '"]');
    if (card) card.classList.add('active');
  }

  function scrollToEvent(event) {
    viewport.scrollLeft = Math.max(0, yearToX(event.year) - viewport.clientWidth / 2);
  }

  function openFromCard(event) {
    controller.requestOpen(event);
  }

  function renderEvent(item) {
    var event = item.event;
    var el = document.createElement('article');
    el.className = 'event ' + event.side;
    el.dataset.collection = event.collection;
    el.dataset.slug = event.slug;
    el.style.left = yearToX(event.year) + 'px';
    el.style.setProperty('--lane', item.lane);
    el.innerHTML = '<button class="card" type="button"><span class="date">' + escapeHtml(event.year + ' · ' + event.category) + '</span><strong>' + escapeHtml(event.title) + '</strong><span class="summary">' + escapeHtml(event.description) + '</span></button><span class="stem"></span>';
    el.querySelector('.card').addEventListener('click', function () {
      openFromCard(event);
    });
    eventsLayer.appendChild(el);
  }

  function updateHeader() {
    var year = Math.round(start + (viewport.scrollLeft + viewport.clientWidth / 2 - offset) / px);
    year = Math.max(start, Math.min(end, year));
    document.getElementById('currentYear').textContent = year;
    document.getElementById('eraName').textContent = eraFor(year);
  }

  function positionInitial() {
    if (controller && controller.currentEvent()) {
      scrollToEvent(controller.currentEvent());
    } else {
      viewport.scrollLeft = Math.max(0, yearToX(initialYear) - viewport.clientWidth / 2);
    }
    updateHeader();
  }

  // 视图初次可见时补上横向定位：隐藏元素在 display:none 时无法设置 scrollLeft。
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(function () {
      if (viewport.clientWidth === 0) return;
      if (!hasPositioned) {
        hasPositioned = true;
        positionInitial();
      } else {
        updateHeader();
      }
    }).observe(viewport);
  }

  function initTimeline(config) {
    data = config.events || [];
    start = config.meta.startYear;
    end = config.meta.endYear;
    px = config.meta.pixelsPerYear;
    initialYear = config.meta.initialYear;
    canvas.style.width = (yearToX(end) + 300) + 'px';
    ticksLayer.innerHTML = '';
    eventsLayer.innerHTML = '';
    for (var year = start; year <= end; year += 10) {
      var tick = document.createElement('span');
      tick.className = 'tick';
      tick.textContent = year;
      tick.style.left = yearToX(year) + 'px';
      ticksLayer.appendChild(tick);
    }
    ['top', 'bottom'].forEach(function (side) {
      assignLanes(data.filter(function (event) { return event.side === side; })).forEach(renderEvent);
    });
    if (viewport.clientWidth > 0) {
      hasPositioned = true;
      positionInitial();
    } else {
      updateHeader();
    }
  }

  document.querySelectorAll('.quick button').forEach(function (button) {
    button.addEventListener('click', function () {
      viewport.scrollTo({ left: yearToX(Number(button.dataset.year)) - viewport.clientWidth / 2, behavior: 'smooth' });
    });
  });
  viewport.addEventListener('scroll', updateHeader);
  viewport.addEventListener('wheel', function (event) {
    // 只有时间轴视图激活时，全局滚轮才转为横移；行旅图志下不劫持纵向滚动。
    if (document.body.dataset.view !== 'timeline') return;
    if (document.body.classList.contains('article-open')) {
      event.preventDefault();
      return;
    }
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
      event.preventDefault();
      viewport.scrollLeft += event.deltaY;
    }
  }, { passive: false });

  /* 时间线清单由构建生成（npm run build）；双击 HTML 的 file:// 打开方式不再支持。 */
  loadSite().then(function (site) {
    controller = site.controller;
    controller.subscribe({
      onOpen: function (event) {
        highlight(event);
        scrollToEvent(event);
      },
      onClose: function () {
        highlight(null);
      }
    });
    initTimeline(site.manifest);
    controller.syncFromHash();
  }).catch(function (error) {
    console.error('时间线清单载入失败：请先运行 npm run build', error);
  });
})();
