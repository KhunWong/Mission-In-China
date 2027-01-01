// 站点共用入口：只载入一次时间线清单，也只创建一个文章弹层控制器。
import { createArticleController } from './article.js';
import { bindViewSwitch } from './view-switch.js';

var sitePromise = null;

export function loadSite() {
  if (sitePromise) return sitePromise;
  sitePromise = fetch('timeline-manifest.json').then(function (response) {
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  }).then(function (manifest) {
    var article = createArticleController({ events: manifest.events || [] });
    var views = bindViewSwitch(article);
    article.bind();
    article.syncFromHash();
    return { manifest, controller: { ...article, views } };
  });
  return sitePromise;
}