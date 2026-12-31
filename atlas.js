// 行旅叙事图志（默认首页）：左侧叙事流 + 右侧世界地图舞台。
// 依赖上游 #6 地理清单与 #7 地图基元；文章弹层与永久链接走 site.js 共享控制器。
import { createAtlasMap, CHINA_NOTE, normalizeCamera, projectSvg } from './atlas-map.js';
import { escapeHtml } from './article.js';
import { loadSite } from './site.js';

var hasDocument = typeof document !== 'undefined';
var stream = hasDocument ? document.getElementById('atlasStream') : null;
var listEl = hasDocument ? document.getElementById('atlasList') : null;
var stageEl = hasDocument ? document.getElementById('atlasStage') : null;
var chipEl = hasDocument ? document.getElementById('atlasChip') : null;
var captionEl = hasDocument ? document.getElementById('atlasCaption') : null;
var geoNoteEl = hasDocument ? document.getElementById('atlasGeoNote') : null;

var events = [];
var cards = new Map();
var selected = null;
var actState = createActState();
var focusedKey = null;
var atlas = null;
var controller = null;

// ---------- 纯状态逻辑（可在 node 测试中直接导入） ----------

export function eventKey(event) {
  return event ? event.collection + '/' + event.slug : '';
}

export function createActState() {
  return { key: null, index: 0 };
}

export function clampActIndex(index, count) {
  var total = Math.floor(Number(count));
  if (!Number.isFinite(total) || total <= 0) return 0;
  var value = Math.floor(Number(index));
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(total - 1, value));
}

// 选中事件时决定幕索引：切换到另一事件一律从第 1 幕（或显式 requested）开始；
// 同一事件（如打开/关闭文章弹层返回）保留当前幕进度，绝不丢失。
export function selectActEvent(state, key, count, requested) {
  var current = state || createActState();
  var total = Math.floor(Number(count));
  if (!Number.isFinite(total) || total <= 0) return { key: key, index: 0 };
  if (current.key !== key) {
    return { key: key, index: clampActIndex(requested == null ? 0 : requested, total) };
  }
  if (requested != null) {
    return { key: key, index: clampActIndex(requested, total) };
  }
  return { key: key, index: clampActIndex(current.index, total) };
}

export function setActEventIndex(state, key, index, count) {
  var current = state || createActState();
  return { key: key != null ? key : current.key, index: clampActIndex(index, count) };
}

export function stepActEvent(state, delta, count) {
  var current = state || createActState();
  var total = Math.floor(Number(count));
  if (!Number.isFinite(total) || total <= 0) return { key: current.key, index: 0 };
  var base = clampActIndex(current.index, total);
  var step = Number(delta);
  if (!Number.isFinite(step)) step = 0;
  return { key: current.key, index: clampActIndex(base + Math.trunc(step), total) };
}

function prefersReducedMotion() {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (error) {
    return false;
  }
}

function replaySwap(el) {
  if (!el || prefersReducedMotion()) return;
  el.classList.remove('is-swap');
  void el.offsetWidth;
  el.classList.add('is-swap');
}

// ---------- 渲染辅助 ----------

function toneOf(event) {
  return event.collection === 'china' ? 'china' : 'church';
}

function scaleLabel(event) {
  var geo = event.geo;
  if (!geo) return '全国性事件';
  if (geo.mode === 'point') return '点 · 城市落点';
  if (geo.mode === 'region') return '面 · 区域范围';
  if (geo.mode === 'route') return geo.acts && geo.acts.length ? '线 · 分幕行程' : '线 · 行程路线';
  return '';
}

function placeLabel(event) {
  var geo = event.geo;
  if (!geo) return CHINA_NOTE;
  if (geo.mode === 'point') return geo.place;
  if (geo.mode === 'region') return geo.label;
  if (geo.mode === 'route') {
    return (geo.waypoints || []).map(function (waypoint) {
      return waypoint.kind === 'extension' ? waypoint.name + '（后续延伸）' : waypoint.name;
    }).join(' → ');
  }
  return '';
}

function geoDetail(event) {
  var geo = event.geo;
  if (!geo) {
    return '<details class="atlas-geo"><summary>地理说明</summary><p>' + escapeHtml(CHINA_NOTE) + '：史料未注明具体城市，聚焦时地图回到中国及东亚全域视角。</p></details>';
  }
  var parts = [];
  if (geo.sourceBasis) parts.push('地理依据：' + geo.sourceBasis);
  if (geo.note) parts.push('说明：' + geo.note);
  if (!parts.length) return '';
  return '<details class="atlas-geo"><summary>地理说明</summary><p>' + parts.map(escapeHtml).join('<br>') + '</p></details>';
}

function actsMarkup(event) {
  var acts = event.geo && event.geo.acts;
  if (!acts || !acts.length) return '';
  return '<div class="atlas-acts" data-acts>' +
    '<div class="atlas-act-dots" role="group" aria-label="分幕步进，可用左右方向键切换，Home 第一幕，End 最后一幕">' +
    acts.map(function (act, index) {
      var current = index === 0;
      return '<button class="atlas-act-dot' + (current ? ' on' : '') + '" type="button" data-act="' + index + '" aria-pressed="' + (current ? 'true' : 'false') + '"' +
        (current ? ' aria-current="step"' : '') + '><i>' + (index + 1) + '</i><span>' + escapeHtml(act.title) + '</span></button>';
    }).join('') +
    '</div>' +
    '<div class="atlas-act-card" data-act-card></div>' +
    '<p class="atlas-act-live" data-act-live role="status" aria-live="polite" aria-atomic="true"></p>' +
    '<div class="atlas-act-nav" role="group" aria-label="前后切换分幕">' +
    '<button class="atlas-act-btn" type="button" data-act-prev aria-label="上一幕">‹ 上一幕</button>' +
    '<span class="atlas-act-pos" data-act-pos></span>' +
    '<button class="atlas-act-btn solid" type="button" data-act-next aria-label="下一幕">下一幕 ›</button>' +
    '</div>' +
    '</div>';
}

function cardMarkup(event, index) {
  var tone = toneOf(event);
  return '<li class="atlas-chapter cat-' + tone + '" data-collection="' + escapeHtml(event.collection) + '" data-slug="' + escapeHtml(event.slug) + '">' +
    '<button class="atlas-chapter-main" type="button" aria-pressed="false">' +
      '<span class="atlas-meta"><span class="atlas-num">' + String(index + 1).padStart(2, '0') + '</span>' +
      '<span class="atlas-tag">' + escapeHtml(event.category) + '</span>' +
      '<span class="atlas-scale">' + escapeHtml(scaleLabel(event)) + '</span></span>' +
      '<span class="atlas-year">' + escapeHtml(event.year) + '</span>' +
      '<span class="atlas-title">' + escapeHtml(event.title) + '</span>' +
      '<span class="atlas-place">' + escapeHtml(placeLabel(event)) + '</span>' +
      '<span class="atlas-summary">' + escapeHtml(event.description) + '</span>' +
    '</button>' +
    geoDetail(event) +
    actsMarkup(event) +
    '<div class="atlas-card-foot">' +
      '<button class="atlas-read" type="button" data-read>' + (event.hasBody ? '阅读正文' : '查看摘要') + '</button>' +
    '</div>' +
  '</li>';
}

function cardEl(event) {
  return cards.get(eventKey(event)) || null;
}

function updateActiveCards() {
  cards.forEach(function (card, key) {
    var active = Boolean(selected && key === eventKey(selected));
    card.classList.toggle('is-active', active);
    var main = card.querySelector('.atlas-chapter-main');
    if (main) main.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function scrollCardTo(event, behavior) {
  var card = cardEl(event);
  if (!card || !stream) return;
  var top = card.offsetTop - 16;
  var bottom = top + card.offsetHeight;
  var viewTop = stream.scrollTop;
  var viewBottom = viewTop + stream.clientHeight;
  if (behavior === 'auto' || top < viewTop || bottom > viewBottom) {
    stream.scrollTo({ top: Math.max(0, top), behavior: behavior === 'auto' ? 'auto' : 'smooth' });
  }
}

function renderChip(event, act, index) {
  if (!event || !chipEl) {
    if (chipEl) chipEl.innerHTML = '';
    return;
  }
  if (act) {
    chipEl.innerHTML = '<b>' + escapeHtml(event.year) + '</b>' + escapeHtml(event.title) +
      ' <span>· 分幕阅读 · 第 ' + (index + 1) + ' / ' + event.geo.acts.length + ' 幕</span>';
    return;
  }
  chipEl.innerHTML = '<b>' + escapeHtml(event.year) + '</b>' + escapeHtml(event.title) +
    ' <span>· ' + escapeHtml(scaleLabel(event)) + '</span>';
}

function renderCaption(event, act, index) {
  if (!captionEl) return;
  if (!event) {
    captionEl.hidden = true;
    if (geoNoteEl) geoNoteEl.hidden = true;
    return;
  }
  captionEl.hidden = false;
  var geo = event.geo;
  var html = '';
  if (act) {
    var reached = geo.waypoints[act.through];
    var isExtension = Boolean(reached && reached.kind === 'extension');
    html += '<span class="atlas-cap-act">第 ' + (index + 1) + ' / ' + geo.acts.length + ' 幕' +
      (isExtension ? ' · 延伸节点' : '') + '</span>';
    html += '<b>' + escapeHtml(act.title) + '</b>';
    if (act.caption) html += '<i>' + escapeHtml(act.caption) + '</i>';
  } else if (geo && geo.mode === 'point') {
    html += '<span class="atlas-cap-act">点 · 城市落点</span>';
    html += '<b>' + escapeHtml(event.title) + '</b>';
    html += '<i>' + escapeHtml(event.year + ' · ' + geo.place) + '</i>';
  } else if (geo && geo.mode === 'region') {
    html += '<span class="atlas-cap-act">面 · 区域范围</span>';
    html += '<b>' + escapeHtml(event.title) + '</b>';
    html += '<i>' + escapeHtml(event.year + ' · ' + geo.label) + '</i>';
  } else if (geo && geo.mode === 'route') {
    html += '<span class="atlas-cap-act">线 · 行程路线</span>';
    html += '<b>' + escapeHtml(event.title) + '</b>';
    html += '<i>' + escapeHtml(event.year + ' · ' + placeLabel(event)) + '</i>';
  } else {
    html += '<span class="atlas-cap-act">全国性事件</span>';
    html += '<b>' + escapeHtml(event.title) + '</b>';
    html += '<i>' + escapeHtml(event.year + ' · 未指明具体城市') + '</i>';
  }
  captionEl.innerHTML = html;

  // 地理依据与示意声明放在底部注记条；无 geo 的事件沿用地图自带的全国性注记。
  if (geoNoteEl) {
    var notes = [];
    if (geo && geo.sourceBasis) notes.push('地理依据：' + geo.sourceBasis);
    if (geo && geo.note) notes.push('说明：' + geo.note);
    geoNoteEl.hidden = !geo || !notes.length;
    geoNoteEl.textContent = notes.join(' · ');
  }
}

function updateActPanel(event, index, options) {
  var opts = options || {};
  var card = cardEl(event);
  if (!card) return;
  var acts = event.geo && event.geo.acts;
  if (!acts || !acts.length) return;
  var act = acts[index];
  if (!act) return;
  card.querySelectorAll('.atlas-act-dot').forEach(function (dot, i) {
    var on = i === index;
    dot.classList.toggle('on', on);
    dot.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (on) dot.setAttribute('aria-current', 'step');
    else dot.removeAttribute('aria-current');
  });
  var actCard = card.querySelector('.atlas-act-card');
  if (actCard) {
    var reached = event.geo.waypoints[act.through];
    var isExtension = Boolean(reached && reached.kind === 'extension');
    var deco = isExtension && act.title.indexOf('延伸') === -1
      ? '<span class="atlas-act-deco">后续延伸</span>'
      : '';
    actCard.innerHTML = deco +
      '<h4>' + escapeHtml(act.title) + '</h4>' +
      '<p>' + escapeHtml(act.caption || '') + '</p>';
    if (!opts.sync) replaySwap(actCard);
  }
  var pos = card.querySelector('[data-act-pos]');
  if (pos) pos.textContent = '第 ' + (index + 1) + ' / ' + acts.length + ' 幕';
  var prev = card.querySelector('[data-act-prev]');
  var next = card.querySelector('[data-act-next]');
  if (prev) prev.disabled = index === 0;
  if (next) next.disabled = index === acts.length - 1;
  var live = card.querySelector('[data-act-live]');
  if (live) {
    if (opts.announce) {
      live.textContent = '第 ' + (index + 1) + ' / ' + acts.length + ' 幕：' + act.title +
        (act.caption ? '。' + act.caption : '');
    } else if (opts.resetLive) {
      live.textContent = '';
    }
  }
}

// 以 act.camera 为基准；若该镜头会把本幕涉及的一对站点挤出画面（例如过紧的 zoom），
// 保持中心不变、只缩放到两点都落在安全区内，避免出现只有空白底图的镜头。
function fitActCamera(act, geo) {
  if (!act.camera) return null;
  var base = normalizeCamera(act.camera);
  var through = Math.floor(Number(act.through));
  var points = [];
  var target = geo.waypoints[through];
  if (target && Array.isArray(target.coord)) points.push(target.coord);
  var previous = through > 0 ? geo.waypoints[through - 1] : null;
  if (previous && Array.isArray(previous.coord)) points.push(previous.coord);
  if (!points.length) return base;
  var rect = stageEl ? stageEl.getBoundingClientRect() : { width: 1, height: 1 };
  var aspect = rect.height > 0 ? rect.width / rect.height : 1;
  var center = projectSvg(base.center[0], base.center[1]);
  var maxDx = 0;
  var maxDy = 0;
  points.forEach(function (coord) {
    var projected = projectSvg(coord[0], coord[1]);
    var dx = projected[0] - center[0];
    while (dx > 180) dx -= 360;
    while (dx < -180) dx += 360;
    maxDx = Math.max(maxDx, Math.abs(dx));
    maxDy = Math.max(maxDy, Math.abs(projected[1] - center[1]));
  });
  var compact = typeof window !== 'undefined' && window.innerWidth <= 900;
  var safeX = compact ? 0.24 : 0.28;
  var safeY = compact ? 0.16 : 0.24;
  var requiredWidth = Math.max(maxDx / safeX, (maxDy * aspect) / safeY, 0.5);
  var currentWidth = 360 / Math.pow(2, base.zoom - 1);
  if (requiredWidth <= currentWidth) return base;
  var zoom = Math.max(1, Math.min(base.zoom, 1 + Math.log2(360 / requiredWidth)));
  return normalizeCamera({ center: base.center, zoom: zoom });
}

function setAct(event, index, options) {
  if (!event || !event.geo || !event.geo.acts || !event.geo.acts.length || !atlas) return;
  var geo = event.geo;
  var acts = geo.acts;
  var opts = options || {};
  var key = eventKey(event);
  var clamped = clampActIndex(index, acts.length);
  actState = setActEventIndex(actState, key, clamped, acts.length);
  if (focusedKey !== key) {
    atlas.focusEvent(event, { keepCamera: true, animate: false });
    focusedKey = key;
  }
  var act = acts[clamped];
  var animate = !opts.initial && !opts.sync;
  atlas.setRouteThrough(act.through, { animate: animate && !opts.resetRoute });
  var camera = fitActCamera(act, geo);
  if (camera) {
    atlas.setCamera(camera, {
      animate: animate,
      duration: opts.initial ? 0 : 620,
    });
  }
  renderChip(event, act, clamped);
  renderCaption(event, act, clamped);
  if (animate) replaySwap(captionEl);
  updateActPanel(event, clamped, {
    sync: opts.sync,
    announce: opts.announce !== false && animate,
    resetLive: opts.resetRoute,
  });
}

function selectEvent(event, options) {
  if (!event || !atlas) return;
  var opts = options || {};
  var key = eventKey(event);
  var switched = !selected || eventKey(selected) !== key;
  selected = event;
  updateActiveCards();
  if (opts.scroll) scrollCardTo(event, opts.initial ? 'auto' : 'smooth');
  var geo = event.geo;
  if (geo && geo.mode === 'route' && geo.acts && geo.acts.length) {
    actState = selectActEvent(actState, key, geo.acts.length, opts.act);
    setAct(event, actState.index, {
      initial: opts.initial,
      sync: opts.sync,
      announce: opts.announce,
      resetRoute: switched || opts.initial || opts.sync,
    });
    return;
  }
  actState = selectActEvent(actState, key, 0);
  var customZoom = Boolean(geo && geo.mode === 'point' && !geo.camera);
  var animate = !opts.initial && !opts.sync;
  atlas.focusEvent(event, { animate: animate, keepCamera: customZoom });
  focusedKey = key;
  if (customZoom) {
    atlas.setCamera({ center: geo.coord, zoom: 4 }, { animate: animate, duration: 520 });
  }
  renderChip(event, null, 0);
  renderCaption(event, null, 0);
  if (animate) replaySwap(captionEl);
}

// 文章弹层关闭后重新对齐背景视图：保持当前选中事件与分幕进度，不滚动、不重播动效。
function syncSelected() {
  if (!selected || !atlas) return;
  var geo = selected.geo;
  var key = eventKey(selected);
  if (geo && geo.mode === 'route' && geo.acts && geo.acts.length) {
    actState = selectActEvent(actState, key, geo.acts.length, null);
    setAct(selected, actState.index, { sync: true, announce: false, resetRoute: false });
    return;
  }
  var customZoom = Boolean(geo && geo.mode === 'point' && !geo.camera);
  atlas.focusEvent(selected, { animate: false, keepCamera: customZoom });
  focusedKey = key;
  if (customZoom) {
    atlas.setCamera({ center: geo.coord, zoom: 4 }, { animate: false });
  }
  renderChip(selected, null, 0);
  renderCaption(selected, null, 0);
}

function restoreAtlasFocus() {
  if (!hasDocument || !selected) return;
  var active = document.activeElement;
  var article = document.getElementById('article');
  var activeInArticle = Boolean(article && active && article.contains(active));
  if (active && active !== document.body && !activeInArticle && document.contains(active)) return;
  var card = cardEl(selected);
  var main = card && card.querySelector('.atlas-chapter-main');
  if (main) {
    try { main.focus({ preventScroll: true }); } catch (error) { main.focus(); }
  }
}

function currentActFor(event) {
  if (selected && eventKey(selected) === eventKey(event)) return actState.index;
  return 0;
}

function goToAct(event, target, source) {
  var acts = event.geo && event.geo.acts;
  if (!acts || !acts.length) return;
  var nextIndex = clampActIndex(target, acts.length);
  var current = currentActFor(event);
  if (selected === event && current === nextIndex) {
    if (source && source.classList && source.classList.contains('atlas-act-dot')) source.focus();
    return;
  }
  if (selected === event) setAct(event, nextIndex, {});
  else selectEvent(event, { act: nextIndex });
  var keepSource = source && source.classList && source.classList.contains('atlas-act-btn') && !source.disabled;
  if (keepSource) return;
  var actsEl = cardEl(event) && cardEl(event).querySelector('[data-acts]');
  var dot = actsEl && actsEl.querySelector('.atlas-act-dot[data-act="' + nextIndex + '"]');
  if (dot) dot.focus();
}

function bindChapterEvents(chapter, event) {
  var main = chapter.querySelector('.atlas-chapter-main');
  if (main) {
    main.addEventListener('click', function () {
      selectEvent(event);
    });
  }
  var read = chapter.querySelector('[data-read]');
  if (read) {
    read.addEventListener('click', function () {
      selectEvent(event);
      controller.requestOpen(event);
    });
  }
  var acts = chapter.querySelector('[data-acts]');
  if (acts) {
    acts.querySelectorAll('.atlas-act-dot').forEach(function (dot) {
      dot.addEventListener('click', function () {
        goToAct(event, Number(dot.dataset.act), dot);
      });
    });
    var prev = acts.querySelector('[data-act-prev]');
    var next = acts.querySelector('[data-act-next]');
    if (prev) {
      prev.addEventListener('click', function () {
        var count = event.geo.acts.length;
        goToAct(event, stepActEvent({ key: eventKey(event), index: currentActFor(event) }, -1, count).index, prev);
      });
    }
    if (next) {
      next.addEventListener('click', function () {
        var count = event.geo.acts.length;
        goToAct(event, stepActEvent({ key: eventKey(event), index: currentActFor(event) }, 1, count).index, next);
      });
    }
    acts.addEventListener('keydown', function (keyEvent) {
      var key = keyEvent.key;
      var delta = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0;
      var isHome = key === 'Home';
      var isEnd = key === 'End';
      if (!delta && !isHome && !isEnd) return;
      if (keyEvent.altKey || keyEvent.ctrlKey || keyEvent.metaKey) return;
      keyEvent.preventDefault();
      var count = event.geo.acts.length;
      var current = currentActFor(event);
      var source = keyEvent.target && keyEvent.target.closest ? keyEvent.target.closest('button') : null;
      var sourceDot = source && source.classList.contains('atlas-act-dot') ? source : null;
      var base = sourceDot ? Number(sourceDot.dataset.act) : current;
      if (!Number.isFinite(base)) base = current;
      var target = isHome ? 0 : isEnd ? count - 1 : clampActIndex(base + delta, count);
      goToAct(event, target, source);
    });
  }
}

function bindListKeyboard() {
  if (!listEl) return;
  listEl.addEventListener('keydown', function (event) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    var main = event.target.closest('.atlas-chapter-main');
    if (!main) return;
    event.preventDefault();
    var chapter = main.closest('.atlas-chapter');
    var all = Array.from(listEl.querySelectorAll('.atlas-chapter'));
    var index = all.indexOf(chapter);
    var target = all[index + (event.key === 'ArrowDown' ? 1 : -1)];
    if (!target) return;
    var targetEvent = events.find(function (item) {
      return eventKey(item) === target.dataset.collection + '/' + target.dataset.slug;
    });
    var targetMain = target.querySelector('.atlas-chapter-main');
    if (targetMain) targetMain.focus();
    if (targetEvent) selectEvent(targetEvent, { scroll: true });
  });
}

function renderList() {
  if (!listEl) return;
  listEl.innerHTML = events.map(cardMarkup).join('');
  events.forEach(function (event, index) {
    var chapter = listEl.children[index];
    cards.set(eventKey(event), chapter);
    bindChapterEvents(chapter, event);
  });
  bindListKeyboard();
}

function nearestToInitialYear(year) {
  var best = events[0];
  var bestDistance = Infinity;
  events.forEach(function (event) {
    var distance = Math.abs(event.year - year);
    if (distance < bestDistance) {
      best = event;
      bestDistance = distance;
    }
  });
  return best;
}

function initAtlas(manifest, articleController) {
  controller = articleController;
  events = (manifest.events || []).slice().sort(function (a, b) {
    return a.year - b.year || a.title.localeCompare(b.title, 'zh-CN');
  });
  atlas = createAtlasMap(stageEl, {
    baseUrl: 'assets/world-110m.json',
    transitionMs: 520,
  });
  atlas.setEvents(events);
  renderList();

  controller.subscribe({
    onOpen: function (event) {
      selectEvent(event, { scroll: true });
    },
    onClose: function () {
      syncSelected();
      restoreAtlasFocus();
    },
  });

  var initial = nearestToInitialYear(manifest.meta && manifest.meta.initialYear != null ? manifest.meta.initialYear : 1807);
  if (initial) {
    selectEvent(initial, { initial: true, scroll: true });
  }
  controller.syncFromHash();
}

if (hasDocument) {
  loadSite().then(function (site) {
    initAtlas(site.manifest, site.controller);
  }).catch(function (error) {
    console.error('行旅图志清单载入失败：请先运行 npm run build', error);
  });
}