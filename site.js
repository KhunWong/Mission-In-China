// 站点共用入口：只载入一次时间线清单，也只创建一个文章弹层控制器。
import { createArticleController } from './article.js';

var sitePromise = null;

export function loadSite() {
  if (sitePromise) return sitePromise;
  sitePromise = fetch('timeline-manifest.json').then(function (response) {
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  }).then(function (manifest) {
    var controller = createArticleController({ events: manifest.events || [] });
    controller.bind();
    return { manifest: manifest, controller: controller };
  });
  return sitePromise;
}