// 内容目录 seam：吃下两个内容库的记录与站点元数据，吐出时间线清单或校验错误列表。
// 本模块不做磁盘 IO；读盘在 scripts/build.js。

const SLUG_PATTERN = /^\d{3,4}-[a-z0-9]+(-[a-z0-9]+)*$/;
const FIELD_KEYS = ['title', 'year', 'description', 'category'];

// 轨道由内容库推出；category 由各条记录的 frontmatter 自定。
const COLLECTIONS = {
  china: { side: 'top', keys: FIELD_KEYS },
  church: { side: 'bottom', keys: FIELD_KEYS },
};

export function buildTimelineManifest({ entries, siteMeta }) {
  const errors = [];
  const events = [];
  for (const entry of entries) {
    if (entry.markdown == null) continue; // 没有文章文件的目录不进清单
    const event = toEvent(entry, errors);
    if (event) events.push(event);
  }
  if (errors.length > 0) return { ok: false, errors };
  events.sort((a, b) => a.year - b.year);
  return { ok: true, manifest: { meta: siteMeta, events } };
}

function toEvent(entry, errors) {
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
    if (!collection.keys.includes(key)) errors.push(`${label}: 不允许的字段 ${key}`);
  }
  for (const key of collection.keys) {
    if (!fields[key] || !fields[key].trim()) errors.push(`${label}: 缺少必填字段 ${key}`);
  }
  if (fields.year && !/^\d+$/.test(fields.year)) {
    errors.push(`${label}: year 必须是整数年份`);
  }
  const geo = entry.geoJson == null ? null : parseGeo(entry.geoJson, label, errors);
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
  if (!Number.isFinite(camera.zoom) || camera.zoom < 1 || camera.zoom > 12) {
    report(`${name}.zoom 必须是 1 到 12 之间的数值`);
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
    const separator = line.indexOf(': ');
    if (separator <= 0) {
      badLines.push(line);
      continue;
    }
    let value = line.slice(separator + 2).trim();
    if (value.length >= 2 && value[0] === value[value.length - 1] && (value[0] === '"' || value[0] === "'")) {
      value = value.slice(1, -1);
    }
    fields[line.slice(0, separator).trim()] = value;
  }
  return { fields, hasBody: match[2].trim().length > 0, badLines };
}
