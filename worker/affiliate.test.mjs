import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trackedBookingUrl } from '../src/lib/providers.js';
import worker from './index.mjs';

const env = {
  TURSO_DATABASE_URL: 'https://unused.invalid',
  TURSO_AUTH_TOKEN: 'unused',
  AFFILIATE_LANDAL: 'https://tc.tradetracker.net/?c=20132&m=12&a=520731&r={ref}&u={path}',
  AFFILIATE_MOLECATEN: 'https://www.molecaten.nl/tradetracker/?tt=2857_12_520731_{ref}&r={path}',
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

test('Molecaten sends the selected chalet and booking parameters exactly as in the link generator', async () => {
  const park = { provider: 'molecaten', code: 'molecaten:6006' };
  const bookingUrl = 'https://www.molecaten.nl/bosbad-hoeven/chalet/2-persoons-chalet-appelbes?ad=20270326&vd=20270330&ap=2&hd=False';
  const weekend = { arrival: '2027-03-26', departure: '2027-03-30', bookingUrl };
  const target = await redirect(trackedBookingUrl(park, weekend, { adults: 2 }, 'feestdagpagina'));
  assert.equal(target.href, 'https://www.molecaten.nl/tradetracker/?tt=2857_12_520731_molecaten-6006-feestdagpagina&r=%2Fbosbad-hoeven%2Fchalet%2F2-persoons-chalet-appelbes%3Fad%3D20270326%26vd%3D20270330%26ap%3D2%26hd%3DFalse');
});

test('Molecaten search preserves the selected park, dates, party and pet in the encoded fragment', async () => {
  const park = { provider: 'molecaten', code: 'molecaten:4006', pricesUrl: 'https://www.molecaten.nl/zoek-boek' };
  const party = { adults: 2, children: 1, pets: 1 };
  const weekend = { arrival: '2027-03-26', departure: '2027-03-29' };
  const target = await redirect(trackedBookingUrl(park, weekend, party, 'kaartje'));
  assert.equal(target.searchParams.get('tt'), '2857_12_520731_molecaten-4006-kaartje');
  const [path, fragment] = target.searchParams.get('r').split('#searchState=');
  assert.equal(path, '/zoek-boek');
  const state = JSON.parse(decodeURIComponent(fragment));
  assert.deepEqual(state.parks, ['4006']);
  assert.deepEqual(state.arrivaldate, ['20270326']);
  assert.deepEqual(state.duration, ['3']);
  assert.deepEqual(state.numberofpeople, ['3']);
  assert.deepEqual(state.pet, ['True']);
});

test('Molecaten tracking can be disabled and never wraps existing tracking links', async () => {
  const page = 'https://www.molecaten.nl/de-koerberg';
  const disabled = { ...env, AFFILIATE_LINKS: '{"molecaten":""}' };
  assert.equal((await redirect(go(page), disabled)).href, page);
  const tracked = await redirect(go(page));
  assert.equal(tracked.searchParams.get('r'), '/de-koerberg');
  assert.equal((await redirect(go(tracked.href))).href, tracked.href);
});

test('the campaigns leave other hosts, other providers and explicit overrides alone', async () => {
  for (const page of ['https://other.landal.nl/park', 'https://www.landal.nl//other.example/', 'https://other.molecaten.nl/park', 'https://www.molecaten.nl//other.example/']) {
    assert.equal((await redirect(go(page))).href, page);
  }
  assert.equal((await redirect(go('https://www.topparken.nl/park'))).href, 'https://www.topparken.nl/tt/?r=%2Fpark');
  const disabled = { ...env, AFFILIATE_LINKS: '{"landal":""}' };
  const page = 'https://www.landal.nl/parken/rabbit-hill';
  assert.equal((await redirect(go(page), disabled)).href, page);
});
