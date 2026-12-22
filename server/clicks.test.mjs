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
