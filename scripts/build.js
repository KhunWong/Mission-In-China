// 构建：扫 content/china 与 content/church 两个内容库，校验并生成时间线清单，
// 把页面、地图基元、清单和各记录文件夹原样放进 dist/。本地与 Netlify 跑同一套构建。
import { cpSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTimelineManifest, createPlaceIndex } from './catalog.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const siteMeta = JSON.parse(readFileSync(join(root, 'site.json'), 'utf8'));
const placeIndex = createPlaceIndex(JSON.parse(readFileSync(join(root, 'places.json'), 'utf8')));

const entries = [];
for (const collection of ['china', 'church']) {
  const dir = join(root, 'content', collection);
  if (!existsSync(dir)) continue;
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    if (!item.isDirectory()) continue;
    const article = join(dir, item.name, 'index.md');
    if (!existsSync(article)) continue; // 半成品目录不上线
    const geo = join(dir, item.name, 'geo.json');
    entries.push({
      collection,
      slug: item.name,
      path: `content/${collection}/${item.name}/index.md`,
      markdown: readFileSync(article, 'utf8'),
      geoJson: existsSync(geo) ? readFileSync(geo, 'utf8') : null,
    });
  }
}

const result = buildTimelineManifest({ entries, siteMeta, placeIndex });
if (!result.ok) {
  console.error('内容库校验失败：');
  for (const message of result.errors) console.error(`  ${message}`);
  process.exit(1);
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
for (const file of ['index.html', 'timeline.css', 'timeline.js', 'atlas-map.css', 'atlas-map.js', 'atlas.css', 'atlas.js', 'article.js', 'site.js', 'view-switch.js']) {
  copyFileSync(join(root, file), join(dist, file));
}
const assets = join(root, 'assets');
if (existsSync(assets)) cpSync(assets, join(dist, 'assets'), { recursive: true });
writeFileSync(join(dist, 'timeline-manifest.json'), JSON.stringify(result.manifest));
for (const entry of entries) {
  cpSync(join(root, 'content', entry.collection, entry.slug), join(dist, 'content', entry.collection, entry.slug), { recursive: true });
}
console.log(`已生成 dist/：${result.manifest.events.length} 条记录`);
