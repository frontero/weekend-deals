import { behaviorScans } from './click-behavior.mjs';
import { affiliateReference, isTestReference } from './affiliate.mjs';
import { shiftDays } from '../shared/weekends.mjs';
import { countsAsVisit } from './events.mjs';

// First active Cloudflare deployments. Never compare earlier direct traffic with campaign reports.
export const CAMPAIGNS = {
  landal: { id: '20132', since: '2026-12-22T10:08:49.630Z' },
  molecaten: { id: '2857', since: '2026-12-22T10:16:57.932Z' },
  topparken: { id: '30138', since: '2026-11-24T08:55:40.561Z' },
};
export const CLICK_PERIODS = [7, 30, 90];
const DAY = 86400000;
const dutchDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Amsterdam' });
export const clickDay = (time) => dutchDay.format(new Date(time));

export function clickWindow(days, now) {
  const to = clickDay(now);
  const from = shiftDays(to, 1 - days);
  // Dutch midnight is either 22:00 or 23:00 UTC on the preceding date, including on DST changes.
  const midnight = Date.parse(from + 'T00:00:00Z');
  const since = new Date(midnight - (clickDay(midnight - 2 * 3600000) === from ? 2 : 1) * 3600000).toISOString();
  return { from, to, since };
}

export function countsAsClick(request) {
  const headers = request.headers;
  if (countsAsVisit(request) === false || headers.get('Sec-Fetch-Site') === 'cross-site') {
    return false;
  }
  if (/prefetch|prerender|preview/i.test([headers.get('Sec-Purpose'), headers.get('Purpose'), headers.get('X-Moz')].join(' '))) {
    return false;
  }
  if (/^(node|undici|axios|go-http-client|okhttp)\b|meta-externalagent|meta-webindexer|scanner|scrapy/i.test(headers.get('User-Agent'))) {
    return false;
  }
  const mode = headers.get('Sec-Fetch-Mode');
  const dest = headers.get('Sec-Fetch-Dest');
  return (mode === null || mode === 'navigate') && (dest === null || dest === 'document');
}

// Quarantine the whole anonymous visitor-day, including the first requests of a scan across providers.
export function suspiciousVisitors(rows) {
  const times = new Map();
  const blocked = new Set();
  for (const { visitor, at, tracking } of rows) {
    if (tracking === 'burst') {
      blocked.add(visitor);
      continue;
    }
    if (visitor === null || visitor === undefined || blocked.has(visitor)) {
      continue;
    }
    const ms = Date.parse(at);
    const recent = times.get(visitor) ?? [];
    recent.push(ms);
    if (recent.length > 12) {
      recent.shift();
    }
    if ((recent.length >= 6 && ms - recent.at(-6) <= 10000) || (recent.length === 12 && ms - recent[0] <= 60000)) {
      blocked.add(visitor);
    }
    times.set(visitor, recent);
  }
  return blocked;
}

function breakdown(rows, key) {
  const totals = new Map();
  for (const row of rows) {
    totals.set(row[key], (totals.get(row[key]) ?? 0) + 1);
  }
  return Array.from(totals, ([name, clicks]) => ({ [key]: name, clicks })).sort((a, b) => b.clicks - a.clicks);
}

function topParks(rows) {
  const parks = new Map();
  for (const { provider, parkCode, name } of rows) {
    if (parkCode === null) {
      continue;
    }
    const park = parks.get(parkCode) ?? { parkCode, provider, name, clicks: 0 };
    park.clicks += 1;
    parks.set(parkCode, park);
  }
  return [...parks.values()].sort((a, b) => b.clicks - a.clicks).slice(0, 20);
}

const visitors = (rows) => new Set(rows.map(({ visitor }) => visitor).filter(Boolean)).size;

function registrationStatus(local, report, checkedAt, now) {
  if (now - checkedAt > DAY && checkedAt > 0) {
    return 'stale';
  }
  if (report?.reconciling === true) {
    return 'reconciling';
  }
  if (report === undefined || report.overall === null) {
    return 'unavailable';
  }
  if (report.overall > 0) {
    return 'registered';
  }
  if (local.some(row => checkedAt - Date.parse(row.at) >= DAY)) {
    return 'missing';
  }
  return local.length > 0 ? 'pending' : 'empty';
}

function compare(provider, rows, { sales, days, from, now }) {
  const campaign = CAMPAIGNS[provider];
  const ours = rows.filter(row => row.provider === provider);
  const eligible = ours.filter(row => Date.parse(row.at) >= Date.parse(campaign.since) && ['affiliate', 'historic'].includes(row.tracking));
  const period = sales?.periods?.[days];
  const checkedAt = Date.parse(sales?.checkedAt) || 0;
  const report = period !== undefined && period.from === from ? period.providers?.[provider] : undefined;
  const synced = eligible.filter(row => Date.parse(row.at) <= checkedAt);
  return {
    provider, since: campaign.since, clicks: ours.length, visitors: visitors(ours),
    affiliate: eligible.length, affiliateVisitors: visitors(eligible), synced: synced.length,
    overall: report?.overall ?? null, unique: report?.unique ?? null,
    status: registrationStatus(eligible, report, checkedAt, now),
  };
}

const referenceOf = row => affiliateReference(`${row.parkCode ?? ''} ${row.source ?? ''}`);
const localTest = row => row.tracking === 'test' || isTestReference(referenceOf(row));

function testClicks(rows, { sales, from, to }) {
  const local = rows.filter(localTest).map(row => ({
    origin: 'Parkjeweg', at: row.at, provider: row.provider, reference: referenceOf(row), status: 'local',
  }));
  const remote = (sales?.tests ?? []).filter(row => row.day >= from && row.day <= to)
    .map(({ provider, at, reference, status }) => ({ origin: 'TradeTracker', provider, at, reference, status }));
  return [...local, ...remote].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

// No visitor identifiers leave the server. Input is ordered by timestamp.
export function clickSummary(rows, unverified, options = {}) {
  const normal = rows.filter(row => localTest(row) === false);
  const blocked = suspiciousVisitors(normal);
  const remaining = normal.filter(row => blocked.has(row.visitor) === false);
  const scans = behaviorScans(remaining, options.evidence);
  const clean = remaining.filter(row => scans.has(row.visitor) === false);
  const days = breakdown(clean.map(row => ({ day: clickDay(row.at) })), 'day');
  return {
    from: options.from, to: options.to, days: days.sort((a, b) => a.day.localeCompare(b.day)),
    providers: breakdown(clean, 'provider'), sources: breakdown(clean, 'source'), parks: topParks(clean),
    total: { clicks: clean.length, visitors: visitors(clean), unverified, suspicious: normal.length - clean.length },
    filtering: { behavior: remaining.length - clean.length, activityAvailable: options.evidence instanceof Map },
    tests: testClicks(rows, options),
    comparison: Object.keys(CAMPAIGNS).map(provider => compare(provider, clean, options)),
  };
}
