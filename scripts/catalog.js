// 内容目录 seam：吃下两个内容库的记录与站点元数据，吐出时间线清单或校验错误列表。
// 本模块不做磁盘 IO；读盘在 scripts/build.js。

const SLUG_PATTERN = /^\d{3,4}-[a-z0-9]+(-[a-z0-9]+)*$/;
const REQUIRED_KEYS = ['title', 'year', 'description', 'category'];
const ALLOWED_KEYS = [...REQUIRED_KEYS, 'location'];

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
  const location = fields.location?.trim();
  const matched = location && placeIndex?.get(location);
  if (location && placeIndex && !matched) {
    errors.push(`${label}: 未找到地点「${location}」，请检查地名拼写或在 places.json 中补充该地点`);
  }
  const geo = entry.geoJson != null
    ? parseGeo(entry.geoJson, label, errors)
    : matched && pointGeo(location, matched);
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

const GEO_FIELDS = {
  point: ['place', 'coord'],
  region: ['label', 'bbox'],
  route: ['waypoints', 'acts'],
};

function parseGeo(text, label, errors) {
  const report = message => errors.push(`${label}: geo.json ${message}`);
  let geo;
  try {
    geo = JSON.parse(text);
  } catch {
    report('不是合法 JSON');
    return null;
  }
  if (typeof geo?.mode !== 'string' || !Object.hasOwn(GEO_FIELDS, geo.mode)) {
    report('的 mode 必须是 point / region / route');
    return null;
  }
  checkObject(geo, '', ['mode', 'note', 'sourceBasis', 'camera', ...GEO_FIELDS[geo.mode]], report);
  for (const key of ['note', 'sourceBasis']) {
    if (geo[key] !== undefined && typeof geo[key] !== 'string') report(`${key} 必须是字符串`);
  }
  checkCamera(geo.camera, 'camera', report);
  if (geo.mode === 'point') {
    if (!nonEmptyString(geo.place)) report('place 必须是非空字符串');
    checkCoord(geo.coord, report);
  } else if (geo.mode === 'region') {
    if (!nonEmptyString(geo.label)) report('label 必须是非空字符串');
    if (!validBbox(geo.bbox)) report('bbox 必须是合法的 [west, south, east, north]，且 west < east、south < north');
  } else {
    checkRoute(geo, report);
  }
  return geo;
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

function validBbox(bbox) {
  if (!Array.isArray(bbox) || bbox.length !== 4) return false;
  const [west, south, east, north] = bbox;
  return validPosition(west, south) && validPosition(east, north) && west < east && south < north;
}

function checkCoord(coord, report) {
  if (!Array.isArray(coord) || coord.length !== 2 || !validPosition(coord[0], coord[1])) {
    report('坐标必须是合法的 [lng, lat]');
  }
}

function checkCamera(camera, name, report) {
  if (camera === undefined || !checkObject(camera, name, ['center', 'zoom'], report)) return;
  checkCoord(camera.center, report);
  checkZoom(camera.zoom, `${name}.zoom`, report);
}

function checkZoom(zoom, name, report) {
  if (!Number.isFinite(zoom) || zoom < 1 || zoom > 12) {
    report(`${name} 必须是 1 到 12 之间的数值`);
  }
}

function checkRoute({ waypoints, acts }, report) {
  if (!Array.isArray(waypoints) || waypoints.length < 2) {
    report('waypoints 必须是至少含 2 个站点的数组');
    return;
  }
  for (const [i, point] of waypoints.entries()) {
    const path = `waypoints[${i}]`;
    if (!checkObject(point, path, ['name', 'coord', 'kind', 'caption'], report)) continue;
    if (!nonEmptyString(point.name)) report(`${path}.name 必须是非空字符串`);
    checkCoord(point.coord, report);
    if (point.kind === undefined) point.kind = 'stop';
    if (!['stop', 'passage', 'extension'].includes(point.kind)) {
      report(`${path}.kind 必须是 stop / passage / extension`);
    }
    if (point.caption !== undefined && typeof point.caption !== 'string') report(`${path}.caption 必须是字符串`);
  }

  if (acts === undefined) return;
  if (!Array.isArray(acts) || acts.length === 0) {
    report('acts 必须是非空数组');
    return;
  }
  let previous = 0;
  for (const [i, act] of acts.entries()) {
    const path = `acts[${i}]`;
    if (!checkObject(act, path, ['title', 'caption', 'through', 'camera'], report)) continue;
    if (!nonEmptyString(act.title)) report(`${path}.title 必须是非空字符串`);
    if (act.caption !== undefined && typeof act.caption !== 'string') report(`${path}.caption 必须是字符串`);
    checkCamera(act.camera, `${path}.camera`, report);
    if (!Number.isInteger(act.through) || act.through < 0 || act.through >= waypoints.length) {
      report(`${path}.through 必须是 0 到 ${waypoints.length - 1} 之间的整数`);
    } else if (act.through < previous) {
      report(`${path}.through 不能小于前一幕的站点索引`);
    } else {
      previous = act.through;
    }
  }
}

// 解析 frontmatter 的一个扁平子集：每行一个 `key: value`，值可加引号。
function parseMarkdown(markdown) {
  const match = markdown.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) return null;
  const fields = {};
  const badLines = [];
  for (const line of match[1].split('\n')) {
    if (!line.trim()) continue;
    const field = line.match(/^([^:]+):(?: (.*))?$/);
    if (!field) {
      badLines.push(line);
      continue;
    }
    let value = field[2]?.trim() ?? '';
    if (value.length >= 2 && value[0] === value[value.length - 1] && (value[0] === '"' || value[0] === "'")) {
      value = value.slice(1, -1);
    }
    fields[field[1].trim()] = value;
  }
  return { fields, hasBody: match[2].trim().length > 0, badLines };
}
