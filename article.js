// 文章弹层：与行旅图志、时间轴两套视图共用的文章打开/关闭与永久链接逻辑。
// 视图在 onBeforeClose 解除背景禁用，onClose 只需处理焦点兜底。

export function parseArticleHash(hash) {
  var match = String(hash || '').match(/^#\/(china|church)\/(\d{3,4}-[a-z0-9]+(?:-[a-z0-9]+)*)$/);
  return match ? { collection: match[1], slug: match[2] } : null;
}

export function articleHash(event) {
  return '#/' + event.collection + '/' + event.slug;
}

export function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c];
  });
}

// 文章里的相对图片改写成该记录的绝对站点路径：页面停在站点根，不能指望浏览器按文章路径解析。
function recordDir(event) {
  return '/' + event.path.replace(/\/index\.md$/, '');
}

function stripFrontmatter(markdown) {
  var match = String(markdown || '').match(/^---\n[\s\S]*?\n---\n?([\s\S]*)$/);
  return match ? match[1].trim() : String(markdown || '').trim();
}

function rewriteRecordImages(markdown, dir) {
  return markdown.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, function (_, alt, src) {
    src = src.trim();
    if (/^(https?:|data:|mailto:|\/)/i.test(src) || src.indexOf('..') !== -1) {
      return '![' + alt + '](' + src + ')';
    }
    return '![' + alt + '](' + dir + '/' + src.replace(/^\.\//, '') + ')';
  });
}

function renderInline(text) {
  var html = escapeHtml(text);
  html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, function (_, alt, src) {
    return '<img src="' + src + '" alt="' + alt + '">';
  });
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
  return html;
}

function renderMarkdown(markdown) {
  return markdown.split(/\n{2,}/).map(function (block) {
    var lines = block.split('\n');
    if (lines[0].indexOf('> ') === 0 || lines[0] === '>') {
      return '<blockquote>' + lines.map(function (line) {
        return renderInline(line.replace(/^>\s?/, ''));
      }).join('<br>') + '</blockquote>';
    }
    var heading = lines[0].match(/^(#{1,3})\s+(.+)$/);
    if (heading && lines.length === 1) {
      var level = Number(heading[1].length) + 1;
      return '<h' + level + '>' + renderInline(heading[2]) + '</h' + level + '>';
    }
    return '<p>' + lines.map(renderInline).join('<br>') + '</p>';
  }).join('');
}

function emptyArticleHash() {
  return location.pathname + location.search + '#/';
}

function hashIsEmpty() {
  return !location.hash || location.hash === '#' || location.hash === '#/';
}

export function createArticleController(options) {
  var events = options.events || [];
  var listeners = [];
  var articleEl = document.getElementById('article');
  var articleMeta = document.getElementById('articleMeta');
  var articleTitle = document.getElementById('articleTitle');
  var articleBody = document.getElementById('articleBody');
  var articleGeneration = 0;
  var currentEvent = null;
  var returnFocus = null;
  var bound = false;

  function findEvent(collection, slug) {
    return events.filter(function (event) {
      return event.collection === collection && event.slug === slug;
    })[0];
  }

  function notifyOpen(event) {
    listeners.forEach(function (listener) {
      if (listener.onOpen) listener.onOpen(event);
    });
  }

  function notifyClose() {
    listeners.forEach(function (listener) {
      if (listener.onClose) listener.onClose();
    });
  }

  function showDescription(event) {
    articleBody.innerHTML = '<p>' + escapeHtml(event.description) + '</p>';
  }

  function focusDialog() {
    var closeButton = articleEl.querySelector('.article-close');
    if (closeButton && typeof closeButton.focus === 'function') {
      try { closeButton.focus({ preventScroll: true }); } catch (error) { closeButton.focus(); }
    }
  }

  function restoreFocus() {
    var target = returnFocus;
    returnFocus = null;
    if (!target?.isConnected || typeof target.focus !== 'function') return;
    if (target.closest('[hidden], [inert]') || target.checkVisibility?.({ visibilityProperty: true }) === false) return;
    try { target.focus({ preventScroll: true }); } catch (error) { target.focus(); }
  }

  function hideArticle() {
    articleGeneration += 1;
    currentEvent = null;
    if (document.activeElement && articleEl.contains(document.activeElement) && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    articleEl.hidden = true;
    document.body.classList.remove('article-open');
    listeners.forEach(function (listener) { listener.onBeforeClose?.(); });
    restoreFocus();
    notifyClose();
  }

  function openArticle(event) {
    if (currentEvent === event && !articleEl.hidden) return;
    var wasHidden = articleEl.hidden;
    if (wasHidden) {
      var active = document.activeElement;
      returnFocus = active && active !== document.body ? active : null;
    }
    var requestId = ++articleGeneration;
    currentEvent = event;
    articleEl.hidden = false;
    document.body.classList.add('article-open');
    articleMeta.textContent = event.category + ' · ' + event.year;
    articleTitle.textContent = event.title;
    if (wasHidden) focusDialog();
    notifyOpen(event);
    if (!event.hasBody) {
      showDescription(event);
      return;
    }
    articleBody.textContent = '正在载入……';
    fetch(event.path).then(function (response) {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.text();
    }).then(function (markdown) {
      if (requestId !== articleGeneration) return;
      var body = rewriteRecordImages(stripFrontmatter(markdown), recordDir(event));
      if (!body) {
        showDescription(event);
        return;
      }
      articleBody.innerHTML = renderMarkdown(body);
    }).catch(function () {
      if (requestId !== articleGeneration) return;
      articleBody.textContent = '文章载入失败。请检查网络，或稍后再打开这一条。';
    });
  }

  function closeArticle() {
    if (parseArticleHash(location.hash)) {
      location.hash = '#/';
      return;
    }
    hideArticle();
    if (!hashIsEmpty()) history.replaceState(null, '', emptyArticleHash());
  }

  function requestOpen(event) {
    var next = articleHash(event);
    if (location.hash === next) {
      openArticle(event);
      return;
    }
    location.hash = next;
  }

  function syncFromHash() {
    var parsed = parseArticleHash(location.hash);
    if (!parsed) {
      if (currentEvent || !articleEl.hidden) hideArticle();
      if (!hashIsEmpty()) history.replaceState(null, '', emptyArticleHash());
      return;
    }
    var event = findEvent(parsed.collection, parsed.slug);
    if (!event) {
      hideArticle();
      history.replaceState(null, '', emptyArticleHash());
      return;
    }
    openArticle(event);
  }

  function bind() {
    if (bound) return;
    bound = true;
    articleEl.addEventListener('click', function (event) {
      if (event.target.closest('[data-close-article]')) closeArticle();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !articleEl.hidden) closeArticle();
    });
    window.addEventListener('hashchange', syncFromHash);
  }

  function subscribe(listener) {
    listeners.push(listener);
    // 晚到的视图订阅时，若弹层已因直达链接打开，立即同步一次定位。
    if (currentEvent && !articleEl.hidden && listener.onOpen) listener.onOpen(currentEvent);
    return function unsubscribe() {
      listeners = listeners.filter(function (item) { return item !== listener; });
    };
  }

  return {
    bind: bind,
    subscribe: subscribe,
    syncFromHash: syncFromHash,
    openArticle: openArticle,
    requestOpen: requestOpen,
    closeArticle: closeArticle,
    hideArticle: hideArticle,
    isOpen: function () { return !articleEl.hidden; },
    currentEvent: function () { return currentEvent; },
  };
}