// 行旅叙事图志（默认首页）：左侧叙事流 + 右侧世界地图舞台。
// 依赖上游 #6 地理清单与 #7 地图基元；文章弹层与永久链接走 site.js 共享控制器。
import { createAtlasMap, CHINA_NOTE, normalizeCamera, projectSvg } from './atlas-map.js';
import { escapeHtml } from './article.js';
import { loadSite } from './site.js';

var stream = document.getElementById('atlasStream');
var listEl = document.getElementById('atlasList');
var stageEl = document.getElementById('atlasStage');
var chipEl = document.getElementById('atlasChip');
var captionEl = document.getElementById('atlasCaption');
var geoNoteEl = document.getElementById('atlasGeoNote');

var events = [];
var cards = new Map();
var selected = null;
var actIndexByEvent = new Map();
var atlas = null;
var controller = null;

function toneOf(event) {
  return event.collection === 'china' ? 'china' : 'church';
}

function eventKey(event) {
  return event.collection + '/' + event.slug;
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
    '<div class="atlas-act-dots" role="group" aria-label="分幕步进">' +
    acts.map(function (act, index) {
      return '<button class="atlas-act-dot" type="button" data-act="' + index + '" aria-pressed="' + (index === 0 ? 'true' : 'false') + '"><i>' + (index + 1) + '</i><span>' + escapeHtml(act.title) + '</span></button>';
    }).join('') +
    '</div>' +
    '<div class="atlas-act-card" aria-live="polite"></div>' +
    '<div class="atlas-act-nav">' +
    '<button class="atlas-act-btn" type="button" data-act-prev>‹ 上一幕</button>' +
    '<span class="atlas-act-pos" data-act-pos></span>' +
    '<button class="atlas-act-btn solid" type="button" data-act-next>下一幕 ›</button>' +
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
  if (!event) {
    chipEl.innerHTML = '';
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

function updateActPanel(event, index) {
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
  }
  var pos = card.querySelector('[data-act-pos]');
  if (pos) pos.textContent = '第 ' + (index + 1) + ' / ' + acts.length + ' 幕';
  var prev = card.querySelector('[data-act-prev]');
  var next = card.querySelector('[data-act-next]');
  if (prev) prev.disabled = index === 0;
  if (next) next.disabled = index === acts.length - 1;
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
  var rect = stageEl.getBoundingClientRect();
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
  var geo = event.geo;
  var acts = geo.acts;
  var clamped = Math.max(0, Math.min(acts.length - 1, index));
  var act = acts[clamped];
  actIndexByEvent.set(eventKey(event), clamped);
  atlas.focusEvent(event);
  atlas.setRouteThrough(act.through);
  var camera = fitActCamera(act, geo);
  if (camera) {
    atlas.setCamera(camera, {
      animate: !options.initial,
      duration: options.initial ? 0 : 620,
    });
  }
  renderChip(event, act, clamped);
  renderCaption(event, act, clamped);
  updateActPanel(event, clamped);
}

function selectEvent(event, options) {
  if (!event || !atlas) return;
  var opts = options || {};
  selected = event;
  updateActiveCards();
  if (opts.scroll) scrollCardTo(event, opts.initial ? 'auto' : 'smooth');
  var geo = event.geo;
  if (geo && geo.mode === 'route' && geo.acts && geo.acts.length) {
    var requested = opts.act != null ? opts.act : (actIndexByEvent.get(eventKey(event)) || 0);
    setAct(event, requested, opts);
    return;
  }
  atlas.focusEvent(event);
  // 城市点保持 act.camera 缺省时的聚焦；单纯城市落点用略宽的东亚视野，避免放大到只有陆地底色。
  if (geo && geo.mode === 'point' && !geo.camera) {
    atlas.setCamera({ center: geo.coord, zoom: 4 }, { animate: !opts.initial, duration: 520 });
  }
  renderChip(event, null, 0);
  renderCaption(event, null, 0);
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
        var index = Number(dot.dataset.act);
        if (selected === event) setAct(event, index, {});
        else selectEvent(event, { act: index });
      });
    });
    var prev = acts.querySelector('[data-act-prev]');
    var next = acts.querySelector('[data-act-next]');
    if (prev) {
      prev.addEventListener('click', function () {
        var current = actIndexByEvent.get(eventKey(event)) || 0;
        if (current > 0) {
          if (selected === event) setAct(event, current - 1, {});
          else selectEvent(event, { act: current - 1 });
        }
      });
    }
    if (next) {
      next.addEventListener('click', function () {
        var current = actIndexByEvent.get(eventKey(event)) || 0;
        if (current < event.geo.acts.length - 1) {
          if (selected === event) setAct(event, current + 1, {});
          else selectEvent(event, { act: current + 1 });
        }
      });
    }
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
  });

  var initial = nearestToInitialYear(manifest.meta && manifest.meta.initialYear != null ? manifest.meta.initialYear : 1807);
  if (initial) {
    selectEvent(initial, { initial: true, scroll: true });
  }
  controller.syncFromHash();
}

loadSite().then(function (site) {
  initAtlas(site.manifest, site.controller);
}).catch(function (error) {
  console.error('行旅图志清单载入失败：请先运行 npm run build', error);
});