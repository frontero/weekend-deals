import { EVENTS_DATASET } from './events.mjs';

const MINUTE = 60000;
export const INTERACTIONS = new Set(['filter', 'sort', 'park', 'party', 'alert', 'more', 'mode', 'weekend', 'found', 'read']);
export const ACTION_SQL = [...INTERACTIONS].map(name => `'${name}'`).join(', ');
const MAX_EVENTS = 10000;
const MAX_CODES = 250;

// Use the existing anonymous daily codes. No new tracking or network requests on the booking route.
export async function visitEvidence(rows, query, since) {
  const codes = [...new Set(rows.filter(row => row.tracking !== 'burst' && row.tracking !== 'test')
    .map(row => row.visitor).filter(code => /^[a-f0-9]{8}$/.test(code)))];
  if (typeof query !== 'function') {
    return null;
  }
  const start = new Date(Date.parse(since) - 2 * MINUTE).toISOString().slice(0, 19).replace('T', ' ');
  const evidence = new Map();
  try {
    for (let offset = 0; offset < codes.length; offset += MAX_CODES) {
      const events = await activityBatch(query, start, codes.slice(offset, offset + MAX_CODES));
      if (events.length === MAX_EVENTS) {
        return null;
      }
      for (const [code, group] of Map.groupBy(events, row => row.visitor)) {
        evidence.set(code, group);
      }
    }
    return evidence;
  } catch {
    return null;
  }
}

function activityBatch(query, start, codes) {
  return query(`SELECT index1 AS visitor, timestamp, blob1 AS event, blob4 AS path
    FROM ${EVENTS_DATASET} WHERE timestamp >= toDateTime('${start}')
    AND index1 IN (${codes.map(code => `'${code}'`).join(',')})
    AND blob1 IN ('view', ${ACTION_SQL})
    ORDER BY timestamp LIMIT ${MAX_EVENTS}`);
}

function scansPages(events, clicks) {
  const views = [];
  for (const { event, timestamp, path } of events) {
    if (event !== 'view' || typeof path !== 'string' || path.startsWith('/') === false) {
      continue;
    }
    const time = Date.parse(timestamp.replace(' ', 'T') + 'Z');
    views.push({ time, path });
    while (time - views[0].time > MINUTE) {
      views.shift();
    }
    if (views.length >= 30 && new Set(views.map(view => view.path)).size >= 30 &&
        clicks.some(row => Math.abs(Date.parse(row.at) - time) <= 2 * MINUTE)) {
      return true;
    }
  }
  return false;
}

// A scanner can follow every card on a list slowly enough to evade a simple rate limit.
function scansCards(rows) {
  const bySource = Map.groupBy(rows.filter(row => row.source && row.parkCode), row => row.source);
  for (const cards of bySource.values()) {
    const recent = [];
    for (const card of cards) {
      recent.push(card);
      while (Date.parse(card.at) - Date.parse(recent[0].at) > MINUTE) {
        recent.shift();
      }
      if (recent.length >= 6 && new Set(recent.map(row => row.parkCode)).size >= 6 &&
          new Set(recent.map(row => row.provider)).size >= 2) {
        return true;
      }
    }
  }
  return false;
}

export function behaviorScans(rows, evidence) {
  const scans = new Set();
  for (const [visitor, clicks] of Map.groupBy(rows, row => row.visitor)) {
    if (visitor === null || visitor === undefined || visitor === '') {
      continue;
    }
    const events = evidence?.get(visitor) ?? [];
    if (events.some(row => INTERACTIONS.has(row.event))) {
      continue;
    }
    if (scansCards(clicks) || scansPages(events, clicks)) {
      scans.add(visitor);
    }
  }
  return scans;
}
