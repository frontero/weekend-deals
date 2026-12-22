import { EVENTS_DATASET } from './events.mjs';
import { affiliateReference, isTestReference } from './affiliate.mjs';

const validEvent = row => /^[a-f0-9]{8}$/.test(row.visitor) && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(row.timestamp);
const referenceOf = row => affiliateReference(`${row.value} ${row.path}`);
const keyOf = row => row.visitor + '|' + row.timestamp;

// Before marked tests were kept out of Analytics Engine, a link check could also request
// a plain provider URL. Only pair an unlabelled request in the very same second and visit.
export function analyticsTests(clicks) {
  const marked = clicks.filter(row => validEvent(row) && isTestReference(referenceOf(row)));
  const keys = new Set(marked.map(keyOf));
  const companions = clicks.filter(row => keys.has(keyOf(row)) && row.value === '' && row.path === '');
  return new Map([...marked.map(row => [row, 'local']), ...companions.map(row => [row, 'probable'])]);
}

export async function previousTests(query, since) {
  if (typeof query !== 'function') {
    return [];
  }
  const start = since.slice(0, 19).replace('T', ' ');
  const rows = await query(`SELECT timestamp, index1 AS visitor, blob2 AS key, blob3 AS value, blob4 AS path
    FROM ${EVENTS_DATASET} WHERE timestamp >= toDateTime('${start}') AND blob1 = 'click'
    AND (blob4 = 'proef' OR (blob3 = '' AND blob4 = '')) ORDER BY timestamp LIMIT 10000`);
  return [...analyticsTests(rows)].map(([row, status]) => ({
    origin: 'Cloudflare', at: row.timestamp.replace(' ', 'T') + 'Z', provider: row.key,
    reference: referenceOf(row), status,
  }));
}

// Keep regular activity by the same visitor, even on the day of a test.
export function excludeTests(tests) {
  if (tests.size === 0) {
    return '';
  }
  const clauses = [...tests.keys()].filter(validEvent).map(row => {
    const fields = [row.key, row.value, row.path];
    if (fields.every(field => /^[a-zA-Z0-9:_-]{0,64}$/.test(field)) === false) {
      return null;
    }
    return `(index1 = '${row.visitor}' AND timestamp >= toDateTime('${row.timestamp}') AND timestamp < toDateTime('${row.timestamp}') + INTERVAL '1' SECOND AND blob2 = '${row.key}' AND blob3 = '${row.value}' AND blob4 = '${row.path}')`;
  }).filter(Boolean);
  return clauses.length === 0 ? '' : ` AND (blob1 != 'click' OR NOT (${clauses.join(' OR ')}))`;
}
