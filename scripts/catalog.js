// 内容目录 seam：吃下两个内容库的记录与站点元数据，吐出时间线清单或校验错误列表。
// 本模块不做磁盘 IO；读盘在 scripts/build.js。

import { fitCamera } from '../atlas-map.js';

const SLUG_PATTERN = /^\d{3,4}-[a-z0-9]+(-[a-z0-9]+)*$/;
const REQUIRED_KEYS = ['title', 'year', 'description', 'category'];
const ALLOWED_KEYS = [...REQUIRED_KEYS, 'location', 'route'];

// 轨道由内容库推出；category 由各条记录的 frontmatter 自定。
const COLLECTIONS = {
  china: { side: 'top' },
  church: { side: 'bottom' },
};

// 只在构建时展开行政全称，避免把「吉林市」等同名地点误当成省份。
const DEFAULT_SUFFIX = { provinces: '省', prefectures: '市', localities: '', countries: '', worldCities: '' };

export function createPlaceIndex(placesData) {
  const index = new Map();
  const fail = message => { throw new Error(`places.json: ${message}`); };
  checkObject(placesData, '词典', Object.keys(DEFAULT_SUFFIX), fail);
  for (const [group, places] of Object.entries(placesData)) {
    if (!Array.isArray(places)) fail(`${group} 必须是数组`);
    for (const [i, place] of places.entries()) {
      const report = message => fail(`${group}[${i}] ${place?.name ?? ''} ${message}`);
      checkObject(place, '地点', ['name', 'coord', 'aliases', 'suffix', 'zoom'], report);
      checkCoord(place.coord, report);
      if (place.zoom !== undefined) checkZoom(place.zoom, 'zoom', report);
      const { name, aliases = [], suffix = DEFAULT_SUFFIX[group] } = place;
      if (!nonEmptyString(name)) report('name 必须是非空字符串');
      if (!Array.isArray(aliases)) report('aliases 必须是数组');
      if (typeof suffix !== 'string' || suffix.trim() !== suffix) report('suffix 必须是行政后缀字符串');
      const names = [name, ...aliases];
      if (suffix) names.push(name + suffix);
      for (const key of names) {
        if (!nonEmptyString(key) || key.trim() !== key) report('地名和别名必须是无首尾空格的非空字符串');
        if (index.has(key)) report(`地名或别名「${key}」重复`);
        index.set(key, place);
      }
    }
  }
  return index;
}

export function buildTimelineManifest({ entries, siteMeta, placeIndex }) {
  const errors = [];
  const events = [];
  for (const entry of entries) {
    if (entry.markdown == null) continue; // 没有文章文件的目录不进清单
    const event = toEvent(entry, placeIndex, errors);
    if (event) events.push(event);
  }
  if (errors.length > 0) return { ok: false, errors };
  events.sort((a, b) => a.year - b.year);
  return { ok: true, manifest: { meta: siteMeta, events } };
}

function toEvent(entry, placeIndex, errors) {
  const label = `${entry.collection}/${entry.slug}`;
  const errorCount = errors.length;
  const collection = COLLECTIONS[entry.collection];
  if (!collection) {
    errors.push(`${label}: 未知内容库`);
    return null;
  }
  if (!SLUG_PATTERN.test(entry.slug)) {
    errors.push(`${label}: 非法 slug，应为「年份-英文短名」，如 1807-morrison-canton`);
  }
  const parsed = parseMarkdown(entry.markdown);
  if (!parsed) {
    errors.push(`${label}: 缺少 frontmatter`);
    return null;
  }
  const { fields, hasBody, badLines } = parsed;
  for (const line of badLines) {
    errors.push(`${label}: frontmatter 无法解析的行「${line}」`);
  }
  for (const key of Object.keys(fields)) {
    if (!ALLOWED_KEYS.includes(key)) errors.push(`${label}: 不允许的字段 ${key}`);
  }
  for (const key of REQUIRED_KEYS) {
    if (!fields[key] || !fields[key].trim()) errors.push(`${label}: 缺少必填字段 ${key}`);
  }
  if (fields.year && !/^\d+$/.test(fields.year)) {
    errors.push(`${label}: year 必须是整数年份`);
  }
  const report = message => { errors.push(`${label}: ${message}`); };
  const location = fields.location?.trim();
  const lookup = name => {
    const place = placeIndex?.get(name);
    if (!place) report(`未找到地点「${name}」，请检查地名拼写或在 places.json 中补充该地点`);
    return place;
  };
  let geo;
  if (fields.route !== undefined && location) {
    report('已填写 route 时无需重复填写 location');
  } else if (fields.route !== undefined) {
    geo = routeGeo(fields.route, lookup, report);
  } else if (location) {
    const place = lookup(location);
    if (place) geo = pointGeo(location, place);
  }
  if (errors.length > errorCount) return null;
  return {
    slug: entry.slug,
    collection: entry.collection,
    year: Number(fields.year),
    title: fields.title,
    description: fields.description,
    category: fields.category,
    side: collection.side,
    path: entry.path,
    hasBody,
    ...(geo && { geo }),
  };
}

function pointGeo(place, { coord, zoom }) {
  return {
    mode: 'point',
    place,
    coord,
    note: '坐标为近似示意。',
    sourceBasis: `依据事件记录地点「${place}」按内置地名词典标注。`,
    ...(zoom !== undefined && { camera: { center: coord, zoom } }),
  };
}

function routeGeo(route, lookup, report) {
  const rows = Array.isArray(route)
    ? route.map(row => row.split(/[|｜]/).map(part => part.trim()))
    : route.split(/->|→/).map(name => [name.trim()]);
  if (rows.length < 2) return report('route 至少需要 2 个站点');

  const waypoints = [];
  const acts = [];
  const hasActs = rows.some(([, title, caption]) => title || caption);
  for (const [i, parts] of rows.entries()) {
    if (parts.length > 3) return report(`route 第 ${i + 1} 站最多写 3 段：地名 | 幕标题 | 幕说明`);
    const [label, title, caption] = parts;
    const marker = label.match(/(?:（示意）|\(示意\)|（延伸）|\(延伸\))$/);
    const name = marker ? label.slice(0, marker.index).trim() : label;
    if (!name) return report(`route 第 ${i + 1} 站缺少地名`);
    const place = lookup(name);
    if (!place) continue;
    const kind = marker ? (marker[0].includes('示意') ? 'passage' : 'extension') : 'stop';
    const point = { name: kind === 'passage' ? label : name, coord: place.coord, kind };
    if (kind === 'extension') point.caption = '后续延伸：' + (title || name).replace(/^后续延伸[：:]\s*/, '');
    waypoints.push(point);
    if (!hasActs) continue;
    const camera = i === 0
      ? { center: place.coord, zoom: place.zoom ?? 4 }
      : fitCamera({ mode: 'route', waypoints: waypoints.slice(-2) });
    acts.push({ title: title || point.name, through: i, ...(caption && { caption }), camera });
  }
  let note = '坐标为近似示意，连线不代表实际路线。';
  if (waypoints.some(point => point.kind === 'passage')) note += '「示意」仅标示大致区域，不指具体地点。';
  if (waypoints.some(point => point.kind === 'extension')) note += '「后续延伸」不属于主行程。';
  return {
    mode: 'route', waypoints, ...(hasActs && { acts }), note,
    sourceBasis: '依据事件记录路线按内置地名词典标注。',
  };
}

function checkObject(value, name, keys, report) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    report(`${name} 必须是对象`);
    return false;
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) report(`不允许的字段 ${name ? `${name}.` : ''}${key}`);
  }
  return true;
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function validPosition(lng, lat) {
  return Number.isFinite(lng) && Math.abs(lng) <= 180 && Number.isFinite(lat) && Math.abs(lat) <= 90;
}

function checkCoord(coord, report) {
  if (!Array.isArray(coord) || coord.length !== 2 || !validPosition(coord[0], coord[1])) {
    report('坐标必须是合法的 [lng, lat]');
  }
}

function checkZoom(zoom, name, report) {
  if (!Number.isFinite(zoom) || zoom < 1 || zoom > 12) {
    report(`${name} 必须是 1 到 12 之间的数值`);
  }
}

// 每行一个 key: value，只有空的 route: 后面可以接站点列表。
function parseMarkdown(markdown) {
  const match = markdown.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) return null;
  const fields = Object.create(null);
  const badLines = [];
  let inRoute = false;
  for (const line of match[1].split('\n')) {
    if (!line.trim()) continue;
    const item = line.match(/^\s*-\s+(.*)$/);
    if (inRoute && item) {
      fields.route.push(item[1]);
      continue;
    }
    inRoute = false;
    const field = line.match(/^([^:]+):(?: (.*))?$/);
    if (!field || item || Object.hasOwn(fields, field[1].trim())) {
      badLines.push(line);
      continue;
    }
    const key = field[1].trim();
    let value = field[2]?.trim() ?? '';
    if (value.length >= 2 && value[0] === value[value.length - 1] && (value[0] === '"' || value[0] === "'")) {
      value = value.slice(1, -1);
    }
    inRoute = key === 'route' && !value;
    fields[key] = inRoute ? [] : value;
  }
  return { fields, hasBody: match[2].trim().length > 0, badLines };
}
