import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trackedBookingUrl } from '../src/lib/providers.js';
import worker from './index.mjs';

const env = {
  TURSO_DATABASE_URL: 'https://unused.invalid',
  TURSO_AUTH_TOKEN: 'unused',
  AFFILIATE_LANDAL: 'https://tc.tradetracker.net/?c=20132&m=12&a=520731&r={ref}&u={path}',
  AFFILIATE_LINKS: JSON.stringify({ topparken: 'https://www.topparken.nl/tt/?r={path}' }),
};

async function redirect(path, settings = env) {
  // Cross-site requests skip click counting, so this test never contacts a database.
  const request = new Request(new URL(path, 'https://parkjeweg.nl'), { headers: { 'Sec-Fetch-Site': 'cross-site' } });
  const response = await worker.fetch(request, settings);
  assert.equal(response.status, 302);
  return new URL(response.headers.get('location'));
}

const go = (url) => '/api/go?' + new URLSearchParams({ url, park: 'HVS', from: 'kaartje' });

test('Parkjeweg sends the complete selected Landal stay to the TradeTracker campaign', async () => {
  const park = { provider: 'landal', code: 'RAB', pricesUrl: 'https://www.landal.nl/parken/rabbit-hill/prijzen-en-beschikbaarheid' };
  const party = { adults: 2, children: 1, pets: 1, accommodationFeatures: ['sauna', 'bad'] };
  const weekend = { arrival: '2027-03-26', departure: '2027-03-30' };
  const target = await redirect(trackedBookingUrl(park, weekend, party, 'kaartje'));
  const { u, ...campaign } = Object.fromEntries(target.searchParams);
  assert.equal(target.origin, 'https://tc.tradetracker.net');
  assert.deepEqual(campaign, { c: '20132', m: '12', a: '520731', r: 'RAB-kaartje' });
  assert.ok(u.startsWith('/parken/rabbit-hill/prijzen-en-beschikbaarheid?adults=2&children=1&pets=1#filter:'));
  assert.deepEqual(JSON.parse(atob(u.split('#filter:')[1])), {
    a: '26-03-2027', d: '30-03-2027', so: 2, s: '3', f: 'sauna|bad',
  });
});

test('Hof van Saksen keeps its own domain and the dates in the campaign destination', async () => {
  const page = 'https://www.hofvansaksen.nl/resort/prijzen-en-beschikbaarheid?adults=2#filter:a+b/c=';
  const target = await redirect(go(page));
  assert.equal(target.searchParams.get('u'), page);
  assert.equal(target.searchParams.get('r'), 'HVS-kaartje');
});

test('the campaign leaves other hosts, other providers and explicit overrides alone', async () => {
  for (const page of ['https://other.landal.nl/park', 'https://www.landal.nl//other.example/', 'https://www.molecaten.nl/park']) {
    assert.equal((await redirect(go(page))).href, page);
  }
  assert.equal((await redirect(go('https://www.topparken.nl/park'))).href, 'https://www.topparken.nl/tt/?r=%2Fpark');
  const disabled = { ...env, AFFILIATE_LINKS: '{"landal":""}' };
  const page = 'https://www.landal.nl/parken/rabbit-hill';
  assert.equal((await redirect(go(page), disabled)).href, page);
});
