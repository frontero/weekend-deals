import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CAMPAIGNS, clickSummary, clickWindow, countsAsClick, suspiciousVisitors } from './clicks.mjs';
import { openDatabase } from './db.mjs';
import { createApiHandler } from './handler.mjs';
import { createClient } from '@libsql/client';

const now = Date.parse('2026-12-24T11:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const window = clickWindow(7, now);
const click = (time, extra = {}) => ({
  visitor: 'hidden-code', at: iso(time), provider: 'landal', tracking: 'affiliate', source: 'kaartje', parkCode: 'HRK', ...extra,
});
function compare(rows, overall = 0, checkedAt = now) {
  const sales = {
    checkedAt: iso(checkedAt),
    periods: { 7: { from: window.from, providers: { landal: { overall, unique: 1 } } } },
  };
  return clickSummary(rows, 5, { ...window, now, days: 7, sales });
}

test('calendar periods are inclusive, starting at midnight in the Netherlands in summer and winter', () => {
  assert.deepEqual(window, { from: '2026-12-18', to: '2026-12-24', since: '2026-12-17T23:00:00.000Z' });
  assert.equal(clickWindow(7, Date.parse('2026-07-07T22:30:00Z')).since, '2026-07-01T22:00:00.000Z');
  assert.equal(clickWindow(1, Date.parse('2026-03-29T13:00:00Z')).since, '2026-03-28T23:00:00.000Z');
  assert.equal(clickWindow(1, Date.parse('2026-10-25T13:00:00Z')).since, '2026-10-24T22:00:00.000Z');
});

test('bots, non-navigation requests, previews and admin clicks never count', () => {
  const request = headers => new Request('https://parkjeweg.nl/api/go', { headers: { 'User-Agent': 'Mozilla/5.0', ...headers } });
  for (const headers of [
    { 'User-Agent': 'Googlebot/2.1' }, { 'User-Agent': 'meta-externalagent' }, { 'User-Agent': 'node' }, { 'User-Agent': '' },
    { 'Sec-Purpose': 'prefetch;prerender' }, { Purpose: 'preview' }, { 'Sec-Fetch-Site': 'cross-site' },
    { 'Sec-Fetch-Dest': 'image' }, { 'Sec-Fetch-Mode': 'cors' }, { Cookie: 'CF_Authorization=abc' },
  ]) {
    assert.equal(countsAsClick(request(headers)), false);
  }
  assert.equal(countsAsClick(request({ 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' })), true);
  assert.equal(countsAsClick(request({})), true);
});

test('a burst excludes the full visitor-day across providers, leaving legitimate repeats and other visitors intact', () => {
  const spike = Array.from({ length: 6 }, (_, index) => click(now + index * 1900, { provider: index % 2 === 0 ? 'landal' : 'molecaten' }));
  const legit = [click(now + 21000, { visitor: 'other' }), click(now + 22000, { visitor: 'other' })];
  const result = compare([...spike, ...legit, click(now + 24000, { visitor: 'history', tracking: 'burst' })]);
  assert.deepEqual(result.total, { clicks: 2, visitors: 1, suspicious: 7, unverified: 5 });
  assert.equal(result.parks[0].clicks, 2);
  assert.equal(result.days[0].clicks, 2);
  assert.equal(result.sources[0].clicks, 2);
  assert.equal(result.providers.length, 1);
  assert.equal(JSON.stringify(result).includes('hidden-code'), false);
  assert.equal(suspiciousVisitors(Array.from({ length: 12 }, (_, i) => click(now + i * 5000))).size, 1);
  assert.equal(suspiciousVisitors(Array.from({ length: 12 }, (_, i) => click(now + i * 6000))).size, 0);
});

test('campaign comparison excludes direct and pre-activation clicks, separates unique and overall and warns after a full day', () => {
  const start = Date.parse(CAMPAIGNS.landal.since);
  const old = [click(start - 1, { tracking: 'historic' }), click(start + 1, { tracking: 'direct' })];
  assert.equal(compare(old).comparison[0].status, 'empty');
  const rows = [...old, click(start), click(start + 50000)];
  const result = compare(rows, 3).comparison[0];
  assert.equal(result.affiliate, 2);
  assert.equal(result.affiliateVisitors, 1);
  assert.equal(result.overall, 3);
  assert.equal(result.unique, 1);
  assert.equal(result.status, 'registered');
  assert.equal(compare(rows).comparison[0].status, 'missing');
  assert.equal(compare([click(now - 86399999)]).comparison[0].status, 'pending');
  assert.equal(compare([click(now - 86400000)]).comparison[0].status, 'missing');
  assert.equal(compare(rows, 0, now - 90000000).comparison[0].status, 'stale');
  assert.equal(compare(rows).comparison[1].status, 'unavailable');
  assert.equal(compare(rows).comparison[1].overall, null);
  assert.equal(compare([click(now)], 0, now - 100).comparison[0].synced, 0);
});

test('real redirects still work for excluded visitors and the protected admin excludes unverified history', async () => {
  const client = createClient({ url: 'file::memory:' });
  const db = await openDatabase(client);
  const handler = createApiHandler(db, { isAdmin: () => true, affiliateLinks: { landal: 'https://network.example/?u={url}' } });
  const go = user => handler(new Request('https://parkjeweg.nl/api/go?url=https://www.landal.nl/', {
    headers: { 'User-Agent': user, 'CF-Connecting-IP': '192.0.2.10' },
  }));
  assert.equal((await go('meta-webindexer/1.1')).status, 302);
  assert.equal((await go('Mozilla/5.0')).status, 302);
  await db.saveClick({ provider: 'landal', visitor: 'historical', tracking: null });
  const data = await (await handler(new Request('https://parkjeweg.nl/api/admin/clicks?days=7'))).json();
  assert.deepEqual(data.total, { clicks: 1, visitors: 1, suspicious: 0, unverified: 1 });
  assert.equal(data.sales, null);
  assert.equal(data.comparison.length, 3);
  client.close();
});

test('a slower sweep across all six popular cards is removed from every total but an interactive visit stays', () => {
  const rows = [0, 7054, 10488, 21807, 33053, 49264].map((delta, index) => click(now + delta, {
    parkCode: 'P' + index, provider: ['topparken', 'molecaten'][index] ?? 'landal', source: 'populair', tracking: 'historic',
  }));
  const providers = Object.fromEntries(Object.keys(CAMPAIGNS).map(key => [key, { overall: 0, unique: 0 }]));
  const sales = { checkedAt: iso(now), periods: { 7: { from: window.from, providers } } };
  const result = clickSummary(rows, 0, { ...window, now, days: 7, sales });
  assert.equal(result.filtering.behavior, 6);
  assert.equal(result.total.visitors, 0);
  assert.equal(result.comparison.every(row => row.affiliate === 0 && row.status === 'empty'), true);
  assert.deepEqual([result.providers, result.sources, result.parks, result.days], [[], [], [], []]);
  assert.equal(compare(rows.slice(1)).total.clicks, 5);
  assert.equal(compare(rows.map(r => ({ ...r, provider: 'landal' }))).total.clicks, 6);
  assert.equal(compare(rows.map(r => ({ ...r, parkCode: 'same' }))).total.clicks, 6);
  assert.equal(compare(rows.map(r => ({ ...r, visitor: null }))).total.clicks, 6);
  const evidence = new Map([['hidden-code', [{ event: 'filter' }]]]);
  assert.equal(clickSummary(rows, 0, { evidence }).total.clicks, 6);
});

test('nearby distinct page scans are filtered, repeat views and unrelated or missing activity are not', async () => {
  const client = createClient({ url: 'file::memory:' });
  const db = await openDatabase(client);
  await db.saveClick({ provider: 'landal', visitor: 'a123bcde', tracking: 'affiliate' }, iso(now));
  const views = Array.from({ length: 30 }, (_, i) => ({
    event: 'view', visitor: 'a123bcde', path: '/park/' + i, timestamp: iso(now - i * 1500).slice(0, 19).replace('T', ' '),
  })).reverse();
  const stats = queryEvents => db.clickStats(window.since, { queryEvents });
  const scan = await stats(async () => views);
  assert.equal(scan.total.clicks, 0);
  assert.equal(scan.filtering.activityAvailable, true);
  assert.equal((await stats(async () => views.slice(1))).total.clicks, 1);
  assert.equal((await stats(async () => views.map(v => ({ ...v, path: '/' })))).total.clicks, 1);
  assert.equal((await stats(async () => views.map(v => ({ ...v, timestamp: '2026-12-24 10:00:00' })))).total.clicks, 1);
  assert.equal((await stats(async () => [...views, { event: 'sort', visitor: 'a123bcde' }])).total.clicks, 1);
  const offline = await stats(async () => { throw new Error('offline'); });
  assert.equal(offline.total.clicks, 1);
  assert.equal(offline.filtering.activityAvailable, false);
  assert.doesNotMatch(JSON.stringify(scan), /a123bcde/);
  client.close();
});

test('explicit test references redirect normally but cannot affect events, totals, graphs or registration warnings', async () => {
  const client = createClient({ url: 'file::memory:' });
  const db = await openDatabase(client);
  const points = [];
  const handler = createApiHandler(db, { isAdmin: () => true, recordEvent: point => points.push(point),
    affiliateLinks: { topparken: 'https://www.topparken.nl/tt/?tt=30138_12_520731_{ref}&r={path}' } });
  const params = new URLSearchParams({ url: 'https://www.topparken.nl/park', from: 'test-pjw-20261222', park: 'topparken:1534' });
  const result = await handler(new Request('https://parkjeweg.nl/api/go?' + params, {
    headers: { 'User-Agent': 'Mozilla/5.0', 'CF-Connecting-IP': '192.0.2.10' },
  }));
  assert.equal(result.status, 302);
  assert.match(result.headers.get('Location'), /topparken-1534-test-pjw-20261222/);
  assert.equal(points.length, 0);
  const data = await (await handler(new Request('https://parkjeweg.nl/api/admin/clicks?days=30'))).json();
  assert.equal(data.total.clicks, 0);
  assert.equal(data.total.suspicious, 0);
  assert.equal(data.tests[0].reference, 'topparken-1534-test-pjw-20261222');
  assert.equal(data.tests[0].origin, 'Parkjeweg');
  assert.equal(data.days.length, 0);
  assert.equal((await db.popularParks('2000-01-01', { minimum: 1, limit: 5 })).size, 0);
  client.close();
});

test('remote tests stay visible only in range, never unmask a missing click or trigger a warning on their own', () => {
  const provider = 'landal';
  const sales = {
    checkedAt: iso(now), periods: { 7: { from: window.from, providers: { landal: { overall: 0, unique: 0 } } } },
    tests: ['2026-12-17', '2026-12-24'].map(day => ({ day, provider, at: day + 'T09:00:00Z', reference: 'test-pjw-day', status: 'accepted' })),
  };
  const options = { ...window, days: 7, sales, now };
  const empty = clickSummary([], 0, options);
  assert.equal(empty.tests.length, 1);
  assert.equal(empty.tests[0].origin, 'TradeTracker');
  assert.equal(empty.comparison[0].status, 'empty');
  const real = click(now - 90000000, { source: 'testpark' });
  assert.equal(clickSummary([real], 0, options).comparison[0].status, 'missing');
});
