import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { after, test } from 'node:test';
import { shiftDays } from '../shared/weekends.mjs';
import { connectFile } from './connect.mjs';
import { openDatabase } from './db.mjs';
import { clientNetwork, createApiHandler } from './handler.mjs';

const directory = mkdtempSync(join(tmpdir(), 'weekend-deals-api-'));
after(() => rmSync(directory, { recursive: true, force: true }));

const open = (name) => openDatabase(connectFile(join(directory, name)).client);
const call = (handle, method, path, body) =>
  handle(new Request(`http://localhost/api${path}`, { method, body: body && JSON.stringify(body) }));

test('the SEO overview aggregates AI arrivals by service and landing page', async () => {
  const db = await open('seo-ai-referrals.db');
  const queryEvents = async (sql) => {
    assert.match(sql, /sum\(_sample_interval\) AS visits/);
    assert.match(sql, /blob1 = 'view' AND blob5 IN \('chatgpt\.com', 'chat\.openai\.com'/);
    return [
      { source: 'chatgpt.com', path: '/cijfers', visits: '3' },
      { source: 'chat.openai.com', path: '/cijfers', visits: '2' },
      { source: 'copilot.com', path: '/', visits: '2' },
      { source: 'claude.ai', path: '//example.com', visits: '4' },
    ];
  };
  const seo = (options) => call(createApiHandler(db, options), 'GET', '/admin/seo');
  const admin = { isAdmin: () => true };
  assert.equal((await seo({ queryEvents })).status, 403);
  const data = await (await seo({ ...admin, queryEvents })).json();
  assert.deepEqual(data.aiReferrals, { days: 30, total: 7, landings: [
    { source: 'ChatGPT', path: '/cijfers', visits: 5 },
    { source: 'Copilot', path: '/', visits: 2 },
  ] });
  assert.deepEqual((await (await seo({ ...admin, queryEvents: async () => [] })).json()).aiReferrals, { days: 30, total: 0, landings: [] });
  const failing = await seo({ ...admin, queryEvents: async () => { throw new Error('Unavailable'); } });
  assert.equal(failing.status, 200);
  assert.equal((await failing.json()).aiReferrals, null);
  db.close();
});

test('the SEO overview warns after confirmed index loss and a material drop across complete weeks', async () => {
  const db = await open('seo-warnings.db');
  const handle = createApiHandler(db, { isAdmin: () => true });
  const report = async () => (await (await call(handle, 'GET', '/admin/seo')).json()).alerts;
  const paths = ['/weekenden', '/regio/overijssel', '/regio/extra'];
  const checkedAt = '2026-11-27T12:00:00.000Z';
  const lastIndexedAt = '2026-11-24T12:00:00.000Z';
  const indexLostAt = '2026-11-26T12:00:00.000Z';
  await db.replacePages(paths.map((path) => ({ path, title: path, description: '', body: '', image: null })), checkedAt);
  const inspect = (path, verdict, at) => db.savePageIndex({
    path, verdict, coverage: verdict === 'NEUTRAL' ? 'Gecrawld - momenteel niet geïndexeerd' : '', lastCrawl: null, checkedAt: at,
  });
  await inspect(paths[0], 'PASS', lastIndexedAt);
  await inspect(paths[0], 'UNKNOWN', '2026-11-25T12:00:00.000Z');
  assert.deepEqual((await report()).indexLosses, []);
  await inspect(paths[0], 'NEUTRAL', indexLostAt);
  await inspect(paths[0], 'NEUTRAL', checkedAt);
  await inspect(paths[0], 'PASS', lastIndexedAt);
  await inspect(paths[1], 'NEUTRAL', checkedAt);
  await inspect(paths[2], 'PASS', lastIndexedAt);
  await inspect(paths[2], 'FAIL', checkedAt);
  await db.saveGooglebotCrawls([{ path: paths[0], visitedAt: indexLostAt, status: 200 }]);
  const days = Array.from({ length: 14 }, (_, index) => ({
    day: shiftDays('2026-11-12', index), impressions: index < 7 ? 100 : 60, clicks: 0,
  }));
  await db.saveSearchTotals({ checkedAt, days: days.filter((_, index) => index !== 4) });
  let alerts = await report();
  assert.equal(alerts.impressions, null);
  assert.equal(alerts.checkedAt, checkedAt);
  assert.deepEqual(alerts.indexLosses, [{
    path: '/weekenden', label: 'Alle weekenden', coverage: 'Gecrawld - momenteel niet geïndexeerd',
    indexLostAt, lastIndexedAt, checkedAt, googlebot: { visitedAt: indexLostAt, status: 200 },
  }]);

  await db.saveSearchTotals({ checkedAt, days });
  alerts = await report();
  assert.equal(alerts.impressions.hasPageData, false);
  assert.equal(alerts.impressions.drops[0].percent, 40);
  await db.saveSeoImpressionWeeks({
    end: days.at(-1).day, checkedAt,
    previous: { '/weekenden': 40, '/regio/overijssel': 55, '/park/weerterbergen': 19 },
    current: { '/weekenden': 30 },
  });
  alerts = await report();
  assert.equal(alerts.impressions.hasPageData, true);
  assert.deepEqual(alerts.impressions.drops.map(({ label, percent }) => [label, percent]), [
    ['Hele website', 40], ['Regio- en landenpagina’s', 100], ['Overijssel', 100],
  ]);

  await inspect(paths[0], 'PASS', '2026-11-28T12:00:00.000Z');
  assert.deepEqual((await report()).indexLosses, []);
  db.close();
});

test('serves the precomputed park list as stored, and an empty one before the first round', async () => {
  const db = await open('overview.db');
  const handle = createApiHandler(db);
  assert.deepEqual(await (await call(handle, 'GET', '/overview')).json(), []);

  await db.saveOverview('a2-c0', { computedAt: 'x', meta: '{}', parks: gzipSync('[{"code":"HDL"}]') });
  const response = await call(handle, 'GET', '/overview');
  assert.equal(response.headers.get('Content-Encoding'), 'gzip');
  assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(await response.arrayBuffer()))), [{ code: 'HDL' }]);
  db.close();
});

test('a scan request is left for the Mac and shown as running', async () => {
  const db = await open('scan.db');
  let started = 0;
  const handle = createApiHandler(db, { isAdmin: () => true, onScanRequested: () => (started += 1) });

  const response = await call(handle, 'POST', '/admin/scan');
  assert.equal(response.status, 202);
  assert.equal((await response.json()).scan.phase, 'requested');
  assert.ok(await db.scanRequestedAt());
  assert.equal(started, 1);
  db.close();
});

test('only the fixed party sizes are collected, so every size has prices ready', async () => {
  const db = await open('parties.db');
  const keys = (await db.followedParties()).map((party) => party.key);
  assert.deepEqual(keys, ['a10-c0', 'a12-c0', 'a2-c0', 'a2-c0-f9266.16402', 'a2-c0-p1', 'a3-c0', 'a4-c0', 'a5-c0', 'a6-c0', 'a8-c0']);
  db.close();
});

test('shared settings leave the party of every viewer alone', async () => {
  const db = await open('settings.db');
  const handle = createApiHandler(db, { isAdmin: () => true });

  const settings = await (await call(handle, 'PUT', '/admin/settings', { rounds: 'daily', children: 2 })).json();
  assert.equal(settings.rounds, 'daily');
  assert.equal(settings.children, 0);
  assert.equal(await db.scanRequestedAt(), null);

  await call(handle, 'PUT', '/admin/settings', { weeksAhead: 26 });
  assert.ok(await db.scanRequestedAt());
  db.close();
});

test('serves the prices of the party size the screen asks for', async () => {
  const db = await open('sizes.db');
  const handle = createApiHandler(db);
  await db.saveOverview('a6-c0', { computedAt: 'a', meta: '{}', parks: gzipSync('[{"code":"SIX"}]') });
  assert.equal((await (await call(handle, 'GET', '/status?party=a6-c0')).json()).shownParty, 'a6-c0');
  const parks = await call(handle, 'GET', '/overview?party=a6-c0');
  assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(await parks.arrayBuffer()))), [{ code: 'SIX' }]);
  db.close();
});

test('a live quote needs a short stay and a known park', async () => {
  const db = await open('quote.db');
  const handle = createApiHandler(db);
  const quote = (body) => call(handle, 'POST', '/quote', { adults: 2, children: 0, ...body });
  assert.equal((await quote({ parkCode: 'HRK', arrival: '2026-11-13', departure: '2026-11-13' })).status, 400);
  assert.equal((await quote({ parkCode: 'HRK', arrival: '2026-11-13', departure: '2026-12-13' })).status, 400);
  assert.equal((await quote({ parkCode: 'HRK', arrival: 'friday', departure: '2026-11-16' })).status, 400);
  assert.equal((await quote({ parkCode: 'NOPE', arrival: '2026-11-13', departure: '2026-11-16' })).status, 404);
  db.close();
});

test('answers unknown routes and failures as JSON', async () => {
  const db = await open('errors.db');
  const handle = createApiHandler(db);
  assert.equal((await call(handle, 'GET', '/nothing')).status, 404);
  db.close();
  const failed = await call(handle, 'GET', '/status');
  assert.equal(failed.status, 500);
  assert.ok((await failed.json()).error);
});

test('a phone sets, lists and removes its own price alerts; its topic is the key', async () => {
  const db = await open('alerts.db');
  const handle = createApiHandler(db);
  const topic = 'weekendjeweg-abcdefghijklmnop';

  assert.equal((await call(handle, 'POST', '/alerts', { topic: 'short' })).status, 400);
  const created = await call(handle, 'POST', '/alerts', {
    topic,
    party: { adults: 4, children: 2 },
    search: { minDiscountPercent: 30, origin: { lat: 52.0907, lng: 5.1214 }, maxDistanceKm: 80 },
    query: 'minDiscountPercent=30',
    label: '30%+ onder normaal',
    seen: [{ parkCode: 'HDL', arrival: '2026-11-13', priceCents: 40000 }],
    primed: true,
  });
  assert.equal(created.status, 201);
  const { id, partyKey } = await created.json();
  // 4 + 2 people watch the list's prices for 6.
  assert.equal(partyKey, 'a6-c0');
  assert.equal((await db.alertDeliveries(id)).get('HDL|2026-11-13'), 40000);

  const listed = await (await call(handle, 'GET', `/alerts?topic=${topic}`)).json();
  assert.deepEqual(listed.map((alert) => alert.label), ['30%+ onder normaal']);
  assert.equal((await (await call(handle, 'GET', '/alerts?topic=weekendjeweg-someoneelse00000')).json()).length, 0);

  assert.equal((await call(handle, 'DELETE', `/alerts?id=${id}&topic=weekendjeweg-someoneelse00000`)).status, 404);
  assert.equal((await call(handle, 'DELETE', `/alerts?id=${id}&topic=${topic}`)).status, 200);
  assert.equal((await db.alerts(topic)).length, 0);
  db.close();
});

test('alerts stay one line, keep only well-formed seen deals, and stop at the daily ceiling for everyone', async () => {
  const db = await open('alert-limits.db');
  const handle = createApiHandler(db);
  const post = (topic, extra = {}) => call(handle, 'POST', '/alerts', { topic, primed: true, ...extra });
  const seen = [
    { parkCode: 'HDL', arrival: '2026-11-13', priceCents: 40000 },
    { parkCode: 'x'.repeat(65), arrival: '2026-11-13', priceCents: 1 },
    { parkCode: 'HDL', arrival: 'soon', priceCents: 1 },
  ];
  const created = await (await post('weekendjeweg-limits000000001', { label: 'Mijn alarm\n::error::nep', seen })).json();
  assert.equal(created.label, 'Mijn alarm ::error::nep');
  assert.equal((await db.alertDeliveries(created.id)).size, 1);

  // Close to the day's ceiling: one more alert fits, the next one not, whatever its topic.
  await db.takeBudget(`alertRows:${new Date().toISOString().slice(0, 10)}`, 47_000, 50_000);
  assert.equal((await post('weekendjeweg-limits000000002')).status, 201);
  assert.equal((await post('weekendjeweg-limits000000003')).status, 503);
  db.close();
});

test('sends a test message to the phone on request', async (t) => {
  const db = await open('alert-test.db');
  const handle = createApiHandler(db);
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent.push({ url, body: JSON.parse(options.body) });
    return new Response('{}');
  });

  const response = await call(handle, 'POST', '/alerts/test', { topic: 'weekendjeweg-abcdefghijklmnop' });
  assert.equal(response.status, 200);
  assert.equal(sent[0].url, 'https://ntfy.sh');
  assert.equal(sent[0].body.topic, 'weekendjeweg-abcdefghijklmnop');
  db.close();
});

test('the admin overview of rounds is only for admins, and the status tells the screen who is one', async () => {
  const db = await open('admin.db');
  const visitor = createApiHandler(db);
  assert.equal((await call(visitor, 'GET', '/admin')).status, 403);
  // Visitors cannot start rounds or change what everyone sees.
  assert.equal((await call(visitor, 'POST', '/admin/scan')).status, 403);
  assert.equal((await call(visitor, 'PUT', '/admin/settings', { weeksAhead: 26 })).status, 403);
  assert.equal(await db.scanRequestedAt(), null);
  assert.equal((await (await call(visitor, 'GET', '/status')).json()).admin, false);

  const scanId = await db.startScan('a2-c0');
  await db.finishScan(scanId);
  await db.saveScanChanges(scanId, null, { prices: 0 });
  const admin = createApiHandler(db, { isAdmin: () => true });
  assert.equal((await (await call(admin, 'GET', '/status')).json()).admin, true);
  const body = await (await call(admin, 'GET', '/admin')).json();
  assert.equal(body.rounds, 'twice-daily');
  assert.equal(body.google.budget, 900);
  assert.deepEqual(body.history.map((round) => [round.id, round.groupKey, round.changes]), [[scanId, 'a2-c0', { prices: 0 }]]);
  db.close();
});

test('the admin overview brings what it takes to link each changed park', async () => {
  const db = await open('admin-parks.db');
  const scanId = await db.startScan('a2-c0');
  const offer = (code) => ({ park: { code, name: `Park ${code}`, pricesUrl: `https://example.org/${code}` }, priceCents: 27000, accommodationCode: 'x', bookingUrl: null });
  await db.savePrices(scanId, { arrival: '2026-11-13', departure: '2026-11-16' }, [offer('HRK'), offer('KWW')]);
  await db.finishScan(scanId);
  await db.saveAccommodations('HRK', [{ code: 'x', name: 'Lariks 6', url: 'https://example.org/HRK/x', facts: [], photos: [] }]);
  const move = { parkCode: 'HRK', parkName: 'Park HRK', arrival: '2026-11-13', oldCents: 30000, newCents: 27000, kind: 'repriced', accommodationCode: 'x' };
  await db.saveScanChanges(scanId, null, { prices: 1, biggest: [move] });
  const body = await (await call(createApiHandler(db, { isAdmin: () => true }), 'GET', '/admin')).json();
  assert.deepEqual(Object.keys(body.parks), ['HRK']);
  assert.deepEqual(body.parks.HRK, {
    code: 'HRK',
    provider: 'landal',
    url: null,
    pricesUrl: 'https://example.org/HRK',
    accommodations: { x: { url: 'https://example.org/HRK/x' } },
  });
  db.close();
});

test('a scan request may name the sizes to collect, only ones that are collected', async () => {
  const db = await open('scan-sizes.db');
  const handle = createApiHandler(db, { isAdmin: () => true });
  assert.equal((await call(handle, 'POST', '/admin/scan', { parties: ['a7-c9'] })).status, 400);
  assert.equal(await db.scanRequestedAt(), null);

  assert.equal((await call(handle, 'POST', '/admin/scan', { parties: ['a2-c0', 'a7-c9'] })).status, 202);
  assert.deepEqual((await db.scanRequest()).parties, ['a2-c0']);
  db.close();
});

test('the admin charts and histories are for admins only, and come as Turso and the collector made them', async () => {
  const db = await open('admin-charts.db');
  const visitor = createApiHandler(db);
  for (const path of ['/admin/stats', '/admin/park?code=HRK', '/admin/weekend?arrival=2026-11-13', '/admin/watch']) {
    assert.equal((await call(visitor, 'GET', path)).status, 403);
  }

  const admin = createApiHandler(db, { isAdmin: () => true });
  assert.equal((await call(admin, 'GET', '/admin/stats?party=a2-c0')).status, 404);
  assert.equal((await call(admin, 'GET', '/admin/watch')).status, 404);
  await db.saveAdminStats('watch', { computedAt: 'x', data: gzipSync('{"runs":1}') });
  const watch = await call(admin, 'GET', '/admin/watch');
  assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(await watch.arrayBuffer()))), { runs: 1 });
  await db.saveAdminStats('a2-c0', { computedAt: 'x', data: gzipSync('{"groupKey":"a2-c0"}') });
  const stats = await call(admin, 'GET', '/admin/stats?party=a2-c0');
  assert.equal(stats.headers.get('Content-Encoding'), 'gzip');
  assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(await stats.arrayBuffer()))), { groupKey: 'a2-c0' });

  const scanId = await db.startScan('a2-c0');
  const offer = { park: { code: 'HRK', name: 'Park HRK' }, priceCents: 27000, accommodationCode: 'x', bookingUrl: null };
  await db.savePrices(scanId, { arrival: '2026-11-13', departure: '2026-11-16' }, [offer]);
  await db.finishScan(scanId);
  const park = await (await call(admin, 'GET', '/admin/park?code=HRK&party=a2-c0')).json();
  assert.equal(park.park.name, 'Park HRK');
  assert.deepEqual(park.rows.map(([, arrival, cents]) => [arrival, cents]), [['2026-11-13', 27000]]);
  assert.equal((await call(admin, 'GET', '/admin/park?code=NOPE&party=a2-c0')).status, 404);

  const weekend = await (await call(admin, 'GET', '/admin/weekend?arrival=2026-11-13&party=a2-c0')).json();
  assert.equal(weekend.arrival, '2026-11-13');
  assert.deepEqual(weekend.parks.map(([code, firstCents]) => [code, firstCents]), [['HRK', 27000]]);
  assert.equal((await call(admin, 'GET', '/admin/weekend?arrival=13-11&party=a2-c0')).status, 400);
  db.close();
});

test('Google reviews: only for parks with a Google place, and within the monthly budget', async () => {
  const db = await open('reviews.db');
  const handle = createApiHandler(db, { googleApiKey: 'key' });
  assert.equal((await call(handle, 'GET', '/reviews?park=HRK')).status, 404);

  await db.saveGoogleRating('HRK', { placeId: 'ChIJabc', placeName: 'Park', rating: 4.2, ratingCount: 10, mapsUrl: 'https://maps' });
  const month = new Date().toISOString().slice(0, 7);
  for (let index = 0; index < 200; index += 1) await db.countGoogleRequest(month, 'googleReviewRequests');
  assert.equal((await call(handle, 'GET', '/reviews?park=HRK')).status, 429);
  assert.equal((await call(createApiHandler(db), 'GET', '/reviews?park=HRK')).status, 503);
  db.close();
});

test('a tracked link counts the click and goes on to the provider, through its affiliate link when set', async () => {
  const db = await open('clicks.db');
  const page = 'https://www.landal.nl/parken/hof-van-saksen?adults=2';
  const handle = createApiHandler(db, { affiliateLinks: { landal: 'https://network.example/c/?dl={url}' } });
  const query = new URLSearchParams({ url: page, park: 'HVS', arrival: '2026-11-13', from: 'kaartje', party: 'a2-c0' });
  const response = await handle(new Request(`http://localhost/api/go?${query}`, { headers: { 'User-Agent': 'Mozilla/5.0' } }));
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('Location'), `https://network.example/c/?dl=${encodeURIComponent(page)}`);

  // Never to any other site.
  assert.equal((await call(handle, 'GET', `/go?${new URLSearchParams({ url: 'https://evil.example/' })}`)).status, 400);

  const stats = await db.clickStats('2000-01-01');
  assert.deepEqual(stats.providers, [{ provider: 'landal', clicks: 1 }]);
  assert.deepEqual(stats.sources, [{ source: 'kaartje', clicks: 1 }]);
  assert.equal(stats.parks[0].parkCode, 'HVS');
  assert.equal(stats.total.clicks, 1);
  assert.equal((await call(handle, 'GET', '/admin/clicks')).status, 403);
  db.close();
});

test('a visitor is known by its network: an IPv4 address as it is, an IPv6 address by its /64', () => {
  assert.equal(clientNetwork('198.51.100.7'), '198.51.100.7');
  assert.equal(clientNetwork('2001:db8:1:2::1'), '2001:db8:1:2::/64');
  assert.equal(clientNetwork('2001:0DB8:0001:0002:abcd:0:0:5'), '2001:db8:1:2::/64');
  assert.equal(clientNetwork('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(clientNetwork('::1'), '0:0:0:0::/64');
  assert.equal(clientNetwork(null), null);
});

test('one visitor clicking again and again makes no park popular, and clicks from other sites do not count', async () => {
  const db = await open('click-visitors.db');
  const handle = createApiHandler(db);
  const go = (ip, headers = {}) =>
    handle(new Request(`http://localhost/api/go?${new URLSearchParams({ url: 'https://www.landal.nl/', park: 'HOT' })}`, { headers: { 'CF-Connecting-IP': ip, 'User-Agent': 'Mozilla/5.0', ...headers } }));
  const popular = async () => [...(await db.popularParks('2000-01-01', { minimum: 5, limit: 12 }))];

  for (let i = 0; i < 5; i += 1) assert.equal((await go('198.51.100.1')).status, 302);
  assert.deepEqual(await popular(), []);
  for (let i = 2; i <= 5; i += 1) await go(`198.51.100.${i}`, { 'Sec-Fetch-Site': 'cross-site' });
  assert.deepEqual(await popular(), []);
  for (let i = 2; i <= 5; i += 1) await go(`198.51.100.${i}`);
  assert.deepEqual(await popular(), [['HOT', 5]]);
  db.close();
});
