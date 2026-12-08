import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shiftDays } from '../shared/weekends.mjs';
import { addressKind, buildPages, isPagePath, serveNotFound, servePage, serveUnavailable, upcomingHolidayStays, upcomingOccasionLinks } from './pages.mjs';

const weekend = (arrival, departure, priceCents, discount, extra = {}) => ({
  arrival,
  departure,
  priceCents,
  discount,
  bookingUrl: `https://www.landal.nl/boeken?aankomst=${arrival}`,
  advice: { verdict: 'neutral', reasons: [] },
  ...extra,
});

const gulpen = {
  code: 'GPN',
  provider: 'landal',
  name: 'Vakantiepark Gulpen',
  city: 'Gulpen',
  region: 'Limburg (NL)',
  country: 'NL',
  lat: 50.81,
  lng: 5.89,
  brand: 'landal',
  baselineCents: 40000,
  facilities: ['overdekt-zwembad', 'heuvels', 'wifi'],
  googleRating: { rating: 4.3, ratingCount: 1200 },
  accommodations: {},
  weekends: [
    weekend('2026-11-06', '2026-11-09', 30000, 0.25, { advice: { verdict: 'book', reasons: [{ code: 'leaving-soon', days: 3 }] } }),
    weekend('2026-11-13', '2026-11-16', 42000, -0.05, { weather: { maxTemp: 14 } }),
    weekend('2026-12-04', '2026-12-07', 52000, -0.3),
  ],
};
// A name straight from a provider, with markup in it.
const hoogduin = {
  code: 'molecaten:6006',
  provider: 'molecaten',
  name: 'Hoogduin <b>',
  city: 'Cadzand',
  country: 'NL',
  lat: 51.37,
  lng: 3.38,
  brand: 'molecaten',
  pricesUrl: 'https://www.molecaten.nl/zoeken',
  baselineCents: null,
  facilities: [],
  googleRating: null,
  accommodations: {},
  weekends: [{ ...weekend('2026-11-06', '2026-11-09', 25000, null), bookingUrl: null }],
};
const soldOut = { code: 'SDT', provider: 'landal', name: 'Vakantiepark Søhøjlandet', city: 'Gjern', country: 'DK', lat: 56.2, lng: 9.7, url: 'https://www.landal.nl/parken/sohojlandet' };
// Nothing known about it but its name: no page.
const bare = { code: 'BAR', provider: 'landal', name: 'Kaal Park', city: 'Ergens', country: 'NL', lat: 52, lng: 5 };
const limburg = (code, name) => ({ code, provider: 'landal', name, city: 'Valkenburg', region: 'Limburg', country: 'NL', lat: 50.86, lng: 5.83 });
const allParks = new Map(
  [gulpen, hoogduin, soldOut, bare, limburg('VKB', 'Valkenburg Heuvelland'), limburg('MHR', 'Mheerbos')].map(({ weekends, ...info }) => [info.code, info]),
);
const valkenier = {
  id: 'Q1',
  name: 'De Valkenier',
  kind: 'Pretpark',
  km: 7.9,
  description: 'pretpark',
  image: { url: 'https://upload.wikimedia.org/valkenier.jpg', page: 'https://commons.wikimedia.org/wiki/File:Valkenier.jpg', author: 'Kleon3', license: 'CC BY-SA 3.0' },
};
const details = {
  facilitiesOf: (code) => ({ VKB: ['heuvels', 'overdekt-zwembad'], MHR: ['bos'] })[code] ?? [],
  accommodations: new Map([
    [
      'GPN',
      {
        timber4: { name: 'Timber Lodge 4', facts: ['55 m²', 'Vrijstaand', 'Geschikt voor 4 personen'], photos: ['https://landal.test/timber.jpg'] },
        villa8: { name: 'Villa 8', facts: ['120 m²', 'Sauna', 'Geschikt voor 8 personen'], photos: [] },
      },
    ],
  ]),
  surroundings: new Map([
    ['GPN', [valkenier]],
    ['SDT', [{ ...valkenier, id: 'Q2', name: 'Himmelbjerget', kind: 'Heuvel', image: null }]],
    ['VKB', [valkenier]],
  ]),
  ratings: new Map(),
  occasionsOf: ({ arrival }) => (arrival === '2026-11-13' ? [{ label: 'Herfstvakantie Zuid', text: 'Het is herfstvakantie in regio Zuid.' }] : []),
};

const pages = buildPages({ parks: [gulpen, hoogduin], allParks, computedAt: '2026-10-29T06:39:10.572Z', details });
const pageAt = (path) => pages.find((page) => page.path === path);

test('all parks compares country prices and availability for exactly the same weekend', () => {
  const germanPark = { ...gulpen, code: 'D01', name: 'Duits testpark', country: 'DE', city: 'Gronau', region: '' };
  germanPark.weekends = [
    weekend('2026-10-30', '2026-11-02', 900, null),
    weekend('2026-11-05', '2026-11-09', 1900, null),
    weekend('2026-11-06', '2026-11-08', 2900, null),
    weekend('2026-11-06', '2026-11-09', 28000, null),
    weekend('2026-11-13', '2026-11-16', 3900, null),
  ];
  const computedAt = '2026-11-05T07:00:00Z';
  const knownParks = new Map([...allParks, [germanPark.code, germanPark]]);
  const page = buildPages({ parks: [gulpen, hoogduin, germanPark], allParks: knownParks, computedAt, details })
    .find(({ path }) => path === '/parken');
  const comparison = page.body.match(/<section aria-labelledby="countries"[\s\S]*?<\/section>/)[0];
  assert.equal(page.title, 'Vakantieparken vergelijken | Prijzen per land');
  assert.match(comparison, /6–9 november 2026<\/strong> voor 2 personen\..*inclusief verplichte toeslagen/);
  assert.match(comparison, /href="\/weekend\/2026-11-06"/);
  assert.match(comparison, /href="\/land\/nederland"[^>]*>Nederland<\/a>[\s\S]*?2 parken met plek[\s\S]*?€ 250/);
  assert.match(comparison, /href="#parken-duitsland"[^>]*>Duitsland<\/a>[\s\S]*?1 park met plek[\s\S]*?€ 280/);
  assert.match(comparison, /Denemarken<\/a>[\s\S]*?Geen prijs gevonden voor dit weekend/);
  assert.match(page.body, /id="parken-duitsland"/);
  assert.ok(page.body.indexOf(comparison) < page.body.indexOf('id="themes"'));

  const empty = buildPages({ parks: [], allParks, computedAt, details }).find(({ path }) => path === '/parken');
  assert.match(empty.body, /Voor de komende weekenden hebben we nog geen vergelijkbare prijzen/);
  assert.match(empty.body, /Nederland<\/a>/);
  assert.doesNotMatch(empty.body, /Bekijk de parken met plek voor dit weekend/);
});

test('selected park introductions describe their own facilities while preserving current prices', () => {
  const examples = [
    ['HVS', 'Vakantiepark Hoog Vaals', '/park/vakantiepark-hoog-vaals', /glijbaan van 50 meter.*12-persoonsbungalow.*Drielandenpunt/],
    ['LGN', 'Vakantiepark De Lommerbergen', '/park/vakantiepark-de-lommerbergen', /babybungalow.*Kids Junglebad.*Kasteel De Keverberg/],
    ['VBS', 'Vakantiepark Het Vennenbos', '/park/vakantiepark-het-vennenbos', /Wild Wave-glijbaan.*kinderbungalow.*Cartierheide/],
  ];
  const parks = [gulpen, ...examples.map(([code, name]) => ({ ...gulpen, code, name }))];
  const built = buildPages({ parks, allParks: new Map(parks.map((park) => [park.code, park])), computedAt: '2026-10-29T06:39:10.572Z' });
  for (const [, , path, expected] of examples) {
    const page = built.find((candidate) => candidate.path === path);
    const intro = page.body.match(/<p id="park-intro"[^>]*>([^<]+)<\/p>/)[1];
    assert.match(intro, expected);
    assert.doesNotMatch(intro, /Normaal kost een weekend/);
    assert.match(page.body, /<p class="text-base leading-relaxed text-ink-secondary">Normaal kost een weekend hier voor 2 personen rond € 400/);
  }
  const unchanged = built.find((candidate) => candidate.path === '/park/vakantiepark-gulpen').body;
  assert.doesNotMatch(unchanged, /id="park-intro"/);
  assert.match(unchanged, /Vakantiepark Gulpen ligt in het heuvelland bij Gulpen/);
});

test('Weerterbergen explains the two names and gives families a choice near the top', () => {
  const park = { ...gulpen, code: 'WRN', name: 'Weerterbergen', city: 'Weert' };
  const pages = buildPages({ parks: [park, gulpen], allParks: new Map([[park.code, park], [gulpen.code, gulpen]]), computedAt: '2026-10-29T06:39:10.572Z' });
  const body = pages.find(({ path }) => path === '/park/weerterbergen').body;
  assert.match(body, /Roompot Weerterbergen<\/strong>.*je boekt Weerterbergen bij Landal/);
  assert.match(body, /golfslagbad.*peuterbad.*Waterbungalow 4.*twee slaapkamers/);
  assert.match(body, /wrg_plat\.pdf[^>]*>Bekijk de officiële parkplattegrond \(pdf\)<\/a>/);
  assert.ok(body.indexOf('id="weerterbergen-gezin"') < body.indexOf('id="cheapest"'));
  assert.doesNotMatch(pages.find(({ path }) => path === '/park/vakantiepark-gulpen').body, /weerterbergen-gezin/);
});

test('Overijssel compares four selected parks on the first two weekends with matching prices', () => {
  const parks = [
    { code: 'OTK', name: 'Vakantiepark Olde Kottink' },
    { code: 'TPS', name: 'Recreatiepark De Tolplas', brand: 'roompot', facilities: ['water'] },
    { code: 'OZL', name: 'Waterstaete Ossenzijl', facilities: ['water'] },
    { code: 'TVD', name: 'Vakantiepark Twenhaarsveld' },
  ].map((park, index) => ({ ...gulpen, ...park, region: 'Overijssel (NL)', weekends: [
    weekend('2026-11-06', park.code === 'TPS' ? '2026-11-08' : '2026-11-09', 9900, 0),
    weekend('2026-11-13', '2026-11-16', (310 + index * 10) * 100, 0),
    weekend('2026-11-20', '2026-11-23', (380 - index * 10) * 100, 0),
  ] }));
  parks.push({
    ...parks[0], code: 'EXTRA', name: 'Ander vakantiepark in Overijssel', facilities: [],
    weekends: [
      weekend('2026-11-13', '2026-11-16', 28000, 0),
      weekend('2026-11-20', '2026-11-22', 9000, 0),
    ],
  });
  const allParks = new Map([...parks, gulpen].map((park) => [park.code, park]));
  const pages = buildPages({ parks: [...parks, gulpen], allParks, computedAt: '2026-11-05T08:00:00Z' });
  const page = pages.find(({ path }) => path === '/regio/overijssel');
  const comparison = page.body.match(/<section aria-labelledby="vergelijk-overijssel"[\s\S]*?<\/section>/)[0];
  assert.match(comparison, /bevat 4 Landal-parken in Overijssel/);
  assert.equal(pages.some(({ path, body }) => path === '/aanbieder/landal/overijssel' || body.includes('href="/aanbieder/landal/overijssel"')), false);
  assert.match(pages.find(({ path }) => path === '/aanbieder/landal').body, /href="\/regio\/overijssel"[^>]*>[^]*?Overijssel/);
  assert.match(comparison, /Twee weekenden van vrijdag tot maandag.*2 personen, inclusief verplichte toeslagen/);
  assert.match(comparison, /Olde Kottink[\s\S]*?vr 13 nov – ma 16 nov[\s\S]*?€ 310[\s\S]*?vr 20 nov – ma 23 nov[\s\S]*?€ 380/);
  assert.doesNotMatch(comparison, /vr 6 nov|€ 99/);
  assert.match(comparison, /Twente[\s\S]*Olde Kottink[\s\S]*€ 310[\s\S]*Twente en Salland[\s\S]*href="\/park\/recreatiepark-de-tolplas"[^>]*>Roompot Recreatiepark De Tolplas<\/a>[\s\S]*Hoge Hexel[\s\S]*€ 320/);
  assert.match(comparison, /Weerribben-Wieden[\s\S]*Waterstaete Ossenzijl[\s\S]*€ 330[\s\S]*Sallandse Heuvelrug[\s\S]*Twenhaarsveld[\s\S]*€ 340/);
  assert.match(comparison, /Kies op prijs of voorzieningen[\s\S]*Laagste totaalprijs[\s\S]*?Ander vakantiepark in Overijssel[\s\S]*?€ 280/);
  assert.match(comparison, /Aan het water[\s\S]*?De Tolplas[\s\S]*?€ 320/);
  assert.match(comparison, /Met binnenzwembad[\s\S]*?Olde Kottink[\s\S]*?€ 310/);
  assert.doesNotMatch(comparison, /€ 90\b/);
  assert.ok(page.body.indexOf('id="vergelijk-overijssel"') < page.body.indexOf('data-sort-controls'));
  const priceLink = /<p[^>]*>Overweeg je ook een park in een andere streek\? <a href="\/regio\/overijssel#vergelijk-overijssel"[^>]*>Vergelijk de prijzen van vakantieparken in Overijssel voor hetzelfde weekend<\/a>\.<\/p>/;
  for (const path of ['/park/vakantiepark-olde-kottink', '/park/vakantiepark-twenhaarsveld']) {
    assert.match(pages.find((page) => page.path === path).body, priceLink);
  }
  assert.doesNotMatch(pages.find(({ path }) => path === '/park/recreatiepark-de-tolplas').body, priceLink);

  const onlyTwoParks = [parks[0], parks[3]];
  const withoutRegionPage = buildPages({
    parks: onlyTwoParks,
    allParks: new Map(onlyTwoParks.map((park) => [park.code, park])),
    computedAt: '2026-11-05T08:00:00Z',
  });
  assert.doesNotMatch(withoutRegionPage.find(({ path }) => path === '/park/vakantiepark-olde-kottink').body, priceLink);
});

test('Ardennen consolidates the Landal list and compares selected parks for a shared weekend', () => {
  const parks = [
    { code: 'VLS', name: 'Village les Gottales' },
    { code: 'NRE', name: 'Glamping Resort Namur Nature' },
    { code: 'VDS', name: 'Resort Val de Bois Durbuy' },
    { code: 'GVR', name: 'Hillview Resort Grandvoir' },
  ].map((park, index) => ({ ...gulpen, ...park, country: 'BE', region: 'Ardennen (BE)', weekends: [
    weekend('2026-11-06', index === 3 ? '2026-11-08' : '2026-11-09', 9900, 0),
    weekend('2026-11-13', '2026-11-16', (210 + index * 10) * 100, 0),
  ] }));
  const allParks = new Map([...parks, gulpen].map((park) => [park.code, park]));
  const pages = buildPages({ parks: [...parks, gulpen], allParks, computedAt: '2026-11-05T08:00:00Z' });
  const region = pages.find(({ path }) => path === '/regio/ardennen');
  const comparison = region.body.match(/<section aria-labelledby="vergelijk-ardennen"[\s\S]*?<\/section>/)[0];
  assert.match(comparison, /Parkjeweg volgt 4 Landal-parken.*in de Ardennen/);
  assert.match(comparison, /vr 13 nov – ma 16 nov.*2 personen, inclusief verplichte toeslagen/);
  assert.match(comparison, /Trois-Ponts[\s\S]*Village les Gottales[\s\S]*€ 210[\s\S]*Gesves[\s\S]*€ 220[\s\S]*Durbuy[\s\S]*€ 230[\s\S]*Neufchâteau[\s\S]*€ 240/);
  assert.ok(region.body.indexOf('id="vergelijk-ardennen"') < region.body.indexOf('data-sort-controls'));
  assert.equal(pages.some(({ path, body }) => path === '/aanbieder/landal/ardennen' || body.includes('href="/aanbieder/landal/ardennen"')), false);
  assert.match(pages.find(({ path }) => path === '/aanbieder/landal').body, /href="\/regio\/ardennen"[^>]*>[^]*?Ardennen/);
});

test('Hof van Saksen shows the first three free weekends in date order with their price differences', () => {
  const park = { ...gulpen, code: 'HSN', name: 'Hof van Saksen', city: 'Nooitgedacht', baselineCents: 77130, weekends: [
    weekend('2026-12-18', '2026-12-21', 30000, 0.61),
    weekend('2026-12-04', '2026-12-07', 188030, -1.438),
    weekend('2026-11-13', '2026-11-16', 20000, 0.74),
    weekend('2026-11-20', '2026-11-23', 74030, 0.04, { observedAt: '2026-11-19T06:00:00Z' }),
    weekend('2026-12-11', '2026-12-14', 77130, 0),
  ] };
  const built = buildPages({ parks: [park, gulpen], allParks: new Map([[park.code, park], [gulpen.code, gulpen]]), computedAt: '2026-11-19T08:00:00Z' });
  const hof = built.find((page) => page.path === '/park/hof-van-saksen');
  const section = hof.body.match(/<section aria-labelledby="next-park-weekends"[\s\S]*?<\/section>/)[0];
  assert.match(hof.title, /vrije weekenden en prijzen/);
  assert.match(section, /gebruikelijke weekendprijs is € 772/);
  assert.match(section, /vr 20 nov – ma 23 nov[\s\S]*€ 741[\s\S]*€ 31 goedkoper dan gebruikelijk \(4%\)[\s\S]*Prijs gecontroleerd op 19 november om 07:00[\s\S]*arrival=2026-11-20/);
  assert.match(section, /vr 4 dec – ma 7 dec[\s\S]*€ 1\.881[\s\S]*€ 1\.109 duurder dan gebruikelijk \(144%\)/);
  assert.match(section, /vr 11 dec – ma 14 dec[\s\S]*Gelijk aan de gebruikelijke prijs/);
  assert.deepEqual([...section.matchAll(/<h3[^>]*>([^<]+)/g)].map(([, range]) => range), ['vr 20 nov – ma 23 nov', 'vr 4 dec – ma 7 dec', 'vr 11 dec – ma 14 dec']);
  assert.match(section, /href="#weekends"/);
  assert.doesNotMatch(built.find((page) => page.path === '/park/vakantiepark-gulpen').body, /next-park-weekends/);
});

test('Hof van Saksen keeps availability useful without a known comparison price or available dates', () => {
  const park = { ...gulpen, code: 'HSN', name: 'Hof van Saksen', baselineCents: null, weekends: [weekend('2026-11-20', '2026-11-23', 74030, null)] };
  const render = (park) => buildPages({ parks: [park], allParks: new Map([[park.code, park]]), computedAt: '2026-11-19T08:00:00Z' }).find(({ path }) => path === '/park/hof-van-saksen').body;
  const withPrice = render(park);
  assert.match(withPrice, /Eerstvolgende vrije weekenden/);
  assert.match(withPrice, /te weinig prijsmetingen om de gebruikelijke weekendprijs te bepalen/);
  const noAvailability = render({ ...park, weekends: [] });
  assert.doesNotMatch(noAvailability, /next-park-weekends/);
  assert.match(noAvailability, /geen vrij weekend/);
});

test('Germany compares parks by region and distance with prices for the same Friday-to-Monday stay', () => {
  const germanPark = (code, name, region, lat, lng, weekends) => ({
    code, name, region, lat, lng, weekends, country: 'DE', provider: 'landal', brand: 'landal', facilities: ['bos'],
  });
  const parks = [
    germanPark('KEE', 'Kronenburger See', 'Noordrijn-Westfalen (DE)', 50.36143, 6.46802, [weekend('2026-11-06', '2026-11-08', 11100, 0)]),
    germanPark('BBM', 'Bad Bentheim', 'Nedersaksen (DE)', 52.3010149, 7.1376898, [weekend('2026-11-06', '2026-11-09', 21900, 0)]),
    germanPark('DTR', 'Eifeler Tor', 'Eifel (DE)', 50.6324, 6.445, [weekend('2026-11-05', '2026-11-08', 9900, 0), weekend('2026-11-06', '2026-11-09', 28500, 0)]),
    germanPark('NEW', 'Park zonder locatie', null, null, null, [weekend('2026-11-13', '2026-11-16', 12300, 0)]),
  ];
  const allParks = new Map([gulpen, ...parks].map((park) => [park.code, park]));
  const built = buildPages({ parks: [gulpen, ...parks], allParks, computedAt: '2026-11-05T06:00:00Z' });
  const germany = built.find((page) => page.path === '/land/duitsland');
  const comparison = germany.body.match(/<section aria-labelledby="vergelijk-duitsland"[\s\S]*?<\/section>/)[0];
  assert.match(germany.title, /Duitsland.*streek.*grensafstand/);
  assert.match(comparison, /Totaalprijzen voor 2 personen, inclusief toeslagen, vr 6 nov – ma 9 nov/);
  assert.match(comparison, /Grafschaft Bentheim<\/th>[\s\S]*?Bad Bentheim<\/a>[\s\S]*?7 km<\/td>[\s\S]*?€ 219<\/td>/);
  assert.match(comparison, /Eifel<\/th>[\s\S]*?Eifeler Tor<\/a>[\s\S]*?34 km<\/td>[\s\S]*?€ 285<\/td>[\s\S]*?Kronenburger See<\/a>[\s\S]*?55 km<\/td>[\s\S]*?Geen prijs<\/td>/);
  assert.match(comparison, /Overig Duitsland<\/th>[\s\S]*?Park zonder locatie<\/a>[\s\S]*?Onbekend<\/td>[\s\S]*?Geen prijs<\/td>/);
  assert.doesNotMatch(comparison, /€ (?:99|111|123)/);
  assert.doesNotMatch(comparison, /duitse-parkmerken/);
  assert.doesNotMatch(built.find((page) => page.path === '/aanbieder/landal/duitsland').body, /vergelijk-duitsland/);
  const comparisonLink = /<p[^>]*>Rijd je vanuit Nederland\? <a href="\/land\/duitsland#vergelijk-duitsland"[^>]*>Vergelijk Duitse vakantieparken op afstand tot de grens en prijs voor hetzelfde weekend<\/a>\.<\/p>/;
  assert.match(comparison, /id="vergelijk-duitsland"/);
  assert.match(built.find(({ path }) => path === '/park/bad-bentheim').body, comparisonLink);
  assert.match(built.find(({ path }) => path === '/park/kronenburger-see').body, comparisonLink);
  assert.doesNotMatch(built.find(({ path }) => path === '/park/eifeler-tor').body, comparisonLink);

  const [kronenburgerSee, badBentheim] = parks;
  const withoutCountryPage = buildPages({
    parks: [kronenburgerSee, badBentheim],
    allParks: new Map([kronenburgerSee, badBentheim].map((park) => [park.code, park])),
    computedAt: '2026-11-05T06:00:00Z',
  });
  assert.doesNotMatch(withoutCountryPage.find(({ path }) => path === '/park/bad-bentheim').body, comparisonLink);
});

test('Germany compares the closest priced park of each brand for the first shared weekend within 125 km', () => {
  const germanPark = (code, name, brand, lat, lng, weekends) => ({
    code, name, brand, lat, lng, weekends, country: 'DE', provider: 'landal', facilities: ['bos'],
  });
  const today = weekend('2026-11-06', '2026-11-09', 19000, 0);
  const early = weekend('2026-11-13', '2026-11-16', 19500, 0);
  const twoNights = weekend('2026-11-13', '2026-11-15', 9900, 0);
  const shared = (price) => weekend('2026-11-20', '2026-11-23', price, 0);
  const parks = [
    germanPark('BBM', 'Bad Bentheim', 'landal', 52.301, 7.137, [today, early, shared(28900)]),
    germanPark('WFT', 'Wirfttal', 'landal', 50.34, 6.54, [shared(22000)]),
    germanPark('DTR', 'Eifeler Tor', 'dormio', 50.6324, 6.445, [today, twoNights, shared(31900)]),
    germanPark('CCH', 'Cochem', 'roompot', 50.119, 7.167, [shared(24600)]),
    germanPark('HWL', 'Hochwald', 'summio', 49.648, 6.811, [early, shared(18000)]),
    germanPark('NOGEO', 'Zonder locatie', 'topparken', null, null, [early, shared(19000)]),
  ];
  const germany = buildPages({
    parks,
    allParks: new Map(parks.map((park) => [park.code, park])),
    computedAt: '2026-11-06T06:00:00Z',
  }).find(({ path }) => path === '/land/duitsland');
  const cards = germany.body.match(/<ul aria-labelledby="duitse-parkmerken"[\s\S]*?<\/ul>/)[0];
  assert.match(germany.body, /20–23 november 2026 · vrijdag tot maandag/);
  assert.match(germany.body, /Totaalprijzen voor 2 personen, inclusief toeslagen, vr 20 nov – ma 23 nov/);
  assert.match(cards, /Landal<\/h4>[\s\S]*?Bad Bentheim<\/a>[\s\S]*?7 km tot de grens[\s\S]*?€ 289[\s\S]*?Goedkoper binnen 125 km[\s\S]*?Wirfttal<\/a>[\s\S]*?€ 220/);
  assert.match(cards, /Dormio<\/h4>[\s\S]*?Eifeler Tor<\/a>[\s\S]*?€ 319[\s\S]*?Dit park van Dormio boek je via Landal/);
  assert.match(cards, /Roompot<\/h4>[\s\S]*?Cochem<\/a>[\s\S]*?109 km tot de grens[\s\S]*?€ 246/);
  assert.doesNotMatch(cards, /Hochwald|Zonder locatie|€ (?:99|190|195)/);
});

test('one page per park with something to tell, per weekend, per country, region and theme with three parks, and the lists', () => {
  assert.deepEqual(pages.map((page) => page.path).sort(), [
    '/aanbieder/landal',
    '/aanbieder/landal/limburg',
    '/cijfers',
    '/feestdag/carnaval',
    '/feestdag/hemelvaart',
    '/feestdag/kerst',
    '/feestdag/oud-en-nieuw',
    '/feestdag/pasen',
    '/feestdag/pinksteren',
    '/land/nederland',
    '/last-minute',
    '/park/hoogduin-b',
    '/park/mheerbos',
    '/park/vakantiepark-gulpen',
    '/park/vakantiepark-sohojlandet',
    '/park/valkenburg-heuvelland',
    '/parken',
    '/regio/limburg',
    '/vakantie/herfstvakantie',
    '/vakantie/kerstvakantie',
    '/vakantie/meivakantie',
    '/vakantie/voorjaarsvakantie',
    '/vakantie/zomervakantie',
    '/weekend/2026-11-06',
    '/weekend/2026-11-13',
    '/weekend/2026-12-04',
    '/weekenden',
  ]);
  assert.match(pageAt('/park/vakantiepark-sohojlandet').body, /geen vrij weekend/);
  assert.match(pageAt('/park/vakantiepark-sohojlandet').body, /Himmelbjerget/);
});

test("a park page tells where it lies, what to sleep in and when it is cheapest, each once", () => {
  const body = pageAt('/park/vakantiepark-gulpen').body;
  assert.match(body, /Vakantiepark Gulpen ligt in het heuvelland bij Gulpen \(Limburg\)\./);
  assert.match(body, /Je kiest uit 2 soorten huisjes voor 4 tot 8 personen\. Eén daarvan heeft een eigen sauna\./);
  assert.match(body, /Normaal kost een weekend hier voor 2 personen rond €\s400\./);
  assert.match(body, /In november ben je het voordeligst uit: gemiddeld €\s360, tegen €\s520 in december\./);
  assert.match(body, /Van de komende 3 weekenden zijn er nog 3 vrij\./);
  assert.match(body, />Zwemmen<\/h3>/);
  assert.match(body, /Goed om te weten: gratis wifi\./);
  assert.match(body, /alt="Timber Lodge 4 bij Landal Vakantiepark Gulpen"/);
  assert.match(body, /Pretpark · 7,9 km/);
  // The credit the photo's license asks for, at the end of the page rather than under the photo.
  assert.match(body, /<summary[^>]*>Fotobronnen<\/summary>[^]*De Valkenier: <a href="https:\/\/commons.wikimedia.org\/wiki\/File:Valkenier.jpg"[^>]*>Kleon3, CC BY-SA 3.0<\/a>/);
  assert.doesNotMatch(body, /Foto: /);
  assert.match(body, /href="\/regio\/limburg"/);
  // Where it lies is said in its text, not again as something to do.
  assert.doesNotMatch(body, /In het heuvelland/);
  assert.equal(body.match(/>De Valkenier</g).length, 1);
});

test('a weekend shows good weather and what makes it special, on the park and on its own page', () => {
  const park = pageAt('/park/vakantiepark-gulpen').body;
  assert.match(park, /Zonnig verwacht, tot 14 °C/);
  assert.match(park, />Herfstvakantie Zuid</);
  assert.match(park, /Weersverwachting van MET Norway/);
  const page = pageAt('/weekend/2026-11-13').body;
  assert.match(page, /Het is herfstvakantie in regio Zuid\./);
  assert.match(page, /Bij 1 park wordt het een zonnig en droog weekend\./);
  assert.doesNotMatch(pageAt('/weekend/2026-11-06').body, /Zonnig verwacht/);
});

test('a region page lists its parks with photos and booking, and the outings most of them have nearby', () => {
  const page = pageAt('/regio/limburg');
  assert.equal(page.title, 'Vakantiepark Limburg: alle parken met weekendprijzen');
  assert.match(page.body, /Heuvels, vakwerkhuizen en het Bourgondische leven/);
  // Its figures as tiles: parks, from what price, deals, where they lie, pools.
  for (const [value, label] of [['3', 'parken'], ['1', 'park minstens 20% onder normaal'], ['2', 'in het heuvelland'], ['2', 'met binnenzwembad']]) {
    assert.match(page.body, new RegExp(`>${value}</span><span[^>]*>${label}<`), label);
  }
  assert.match(page.body, /from=regiopagina/);
  assert.match(page.body, /Uitjes in Limburg/);
  assert.ok(page.body.indexOf('Vakantiepark Gulpen') < page.body.indexOf('Mheerbos'), 'parks with a free weekend first');
});

test('a park page shows its cheapest weekend and books through the tracked link', () => {
  const page = pageAt('/park/vakantiepark-gulpen');
  assert.equal(page.title, 'Landal Vakantiepark Gulpen: weekendprijzen en aanbiedingen');
  assert.match(page.description, /Vanaf €\s300 voor 2 personen/);
  assert.match(page.body, /href="\/api\/go\?url=[^"]+from=parkpagina/);
  assert.match(page.body, /rel="sponsored noopener"/);
  assert.match(page.body, /Nu boeken: Vertrek over 3 dagen/);
  assert.match(page.body, /25% voordeliger/);
  assert.match(page.body, /Overdekt zwembad/);
  assert.match(page.body, /href="\/park\/hoogduin-b"/);
});

test('a weekend page lists the parks cheapest first, with the biggest deals on top', () => {
  const page = pageAt('/weekend/2026-11-06');
  assert.equal(page.title, 'Weekendje weg 6–9 november 2026: vakantieparken met plek');
  assert.match(page.body, /Grootste buitenkansjes/);
  assert.match(page.body, /from=weekendpagina/);
  const all = page.body.slice(page.body.indexOf('Alle parken met plek'));
  assert.ok(all.indexOf('Hoogduin') < all.indexOf('Gulpen'));
  assert.match(page.body, /href="\/weekend\/2026-11-13"/);
});

test('a card says when its price was last seen at the provider, in Dutch time', () => {
  const seen = { ...gulpen, weekends: [weekend('2026-11-06', '2026-11-09', 30000, 0.25, { observedAt: '2026-10-29T05:57:00.000Z' })] };
  const built = buildPages({ parks: [seen], allParks, computedAt: '2026-10-29T06:39:10.572Z', details });
  const at = (path) => built.find((page) => page.path === path).body;
  assert.match(at('/weekend/2026-11-06'), /Prijs gecontroleerd op 29 oktober[^<]*06:57/);
  assert.match(at('/regio/limburg'), /Prijs gecontroleerd op 29 oktober/);
  assert.doesNotMatch(pageAt('/weekend/2026-11-06').body, /Prijs gecontroleerd/, 'nothing without a time');
});

test('a park page tells search engines its lowest and highest weekend price', () => {
  const [, json] = pageAt('/park/vakantiepark-gulpen').body.match(/<script type="application\/ld\+json">(\{"@context":"https:\/\/schema.org","@type":"Product".*?)<\/script>/);
  const data = JSON.parse(json);
  assert.equal(data.name, 'Weekendje weg bij Landal Vakantiepark Gulpen');
  assert.deepEqual(data.offers, {
    '@type': 'AggregateOffer',
    priceCurrency: 'EUR',
    lowPrice: '300.00',
    highPrice: '520.00',
    offerCount: 3,
    availability: 'https://schema.org/InStock',
    url: 'https://parkjeweg.nl/park/vakantiepark-gulpen',
  });
  assert.doesNotMatch(pageAt('/park/vakantiepark-sohojlandet').body, /"@type":"Product"/, 'nothing without a free weekend');
});

test("a park's large photo is asked for first and in a width that fits the screen", () => {
  const built = buildPages({ parks: [{ ...gulpen, imageUrl: 'https://photos.test/gulpen-3x2?t=cw500' }, { ...hoogduin, imageUrl: 'https://molecaten.test/hoogduin.jpg' }], allParks, computedAt: '2026-10-29T06:39:10.572Z', details });
  const at = (path) => built.find((page) => page.path === path).body;
  assert.match(at('/park/vakantiepark-gulpen'), /<img src="https:\/\/photos.test\/gulpen-3x2\?t=cw1200" srcset="https:\/\/photos.test\/gulpen-3x2\?t=cw480 480w, [^"]*cw800 800w, [^"]*cw1200 1200w" sizes="[^"]+" alt="Landal Vakantiepark Gulpen" fetchpriority="high"/);
  assert.match(at('/park/hoogduin-b'), /<img src="https:\/\/molecaten.test\/hoogduin.jpg" alt="[^"]+" fetchpriority="high"/, 'one width where the provider serves one');
});

test("providers' names are escaped", () => {
  const body = pageAt('/weekend/2026-11-06').body;
  assert.match(body, /Hoogduin &#60;b&#62;/);
  assert.doesNotMatch(body, /<b>/);
});

test('only page paths go to the pages', () => {
  for (const path of ['/parken', '/weekenden', '/park/vakantiepark-gulpen', '/weekend/2026-11-06', '/regio/limburg', '/thema/aan-zee', '/feestdag/kerst', '/vakantie/voorjaarsvakantie', '/privacy', '/zo-werkt-het', '/sitemap.xml', '/robots.txt']) {
    assert.ok(isPagePath(path), path);
  }
  for (const path of ['/', '/beheer', '/park/', '/park/Gulpen', '/weekend/6-november', '/api/go', '/parken/x']) {
    assert.ok(!isPagePath(path), path);
  }
});

test('serves a stored page in the site frame, a 404 page, the sitemap and robots.txt', async () => {
  const stored = pageAt('/parken');
  const db = {
    page: async (path) => (path === '/parken' ? stored : null),
    pagePaths: async () => ['/parken', '/regio/overijssel', '/aanbieder/landal/ardennen', '/aanbieder/landal/overijssel']
      .map((path) => ({ path, computedAt: '2026-10-29T06:39:10.572Z' })),
  };
  const serve = (path) => servePage(db, new Request(`https://weekendjeweg.test${path}`), { stylesheet: '/assets/index-abc.css' });

  const page = await serve('/parken');
  assert.equal(page.status, 200);
  // No other site may show the page in a frame.
  assert.equal(page.headers.get('Content-Security-Policy'), "frame-ancestors 'none'");
  const text = await page.text();
  assert.match(text, /<link rel="stylesheet" href="\/assets\/index-abc.css" \/>/);
  assert.match(text, /<link rel="canonical" href="https:\/\/weekendjeweg.test\/parken" \/>/);
  assert.match(text, /affiliate-links/);
  assert.doesNotMatch(text, /<script type="module"/);
  assert.match(text, /<form data-feedback hidden[^]*Heb je gevonden wat je zocht\?/);
  assert.match(text, /add\('read', 'half'\)[^]*replace\(\/\[\^\\p\{L\}/, 'the counting script, with its regular expression intact');

  assert.equal((await serve('/park/weg')).status, 404);
  for (const region of ['ardennen', 'overijssel']) {
    const moved = await serve(`/aanbieder/landal/${region}?utm_source=test`);
    assert.equal(moved.status, 301);
    assert.equal(moved.headers.get('Location'), `https://weekendjeweg.test/regio/${region}?utm_source=test`);
  }
  const privacy = await (await serve('/privacy')).text();
  assert.match(privacy, /niet je IP-adres/);
  assert.match(privacy, /mailto:contact@weekendjeweg.test/);
  const sitemap = await (await serve('/sitemap.xml')).text();
  assert.match(sitemap, /<loc>https:\/\/weekendjeweg.test\/parken<\/loc><lastmod>2026-10-29<\/lastmod>/);
  assert.match(sitemap, /<loc>https:\/\/weekendjeweg.test\/regio\/overijssel<\/loc>/);
  assert.doesNotMatch(sitemap, /\/aanbieder\/landal\/(?:ardennen|overijssel)/);
  assert.match(await (await serve('/robots.txt')).text(), /Disallow: \/api\//);
  const how = await serve('/zo-werkt-het');
  assert.equal(how.status, 200);
  const howText = await how.text();
  assert.match(howText, /voor hetzelfde gezelschap.*gemiddelde van de prijzen.*middelste van die weekendgemiddelden.*vanaf 4 gemeten weekenden/);
  assert.match(howText, /minstens 20% onder de normale prijs[^]*affiliate-links/);
  assert.match(howText, /<p[^>]*><a href="\/cijfers"[^>]*>Wanneer zijn vakantieparken het goedkoopst\?<\/a> Bekijk/);
  assert.match(await (await serve('/sitemap.xml')).text(), /<loc>https:\/\/weekendjeweg.test\/zo-werkt-het<\/loc>/);
});

test('the last-minute page shows the coming weekends, the biggest deals first', () => {
  const page = pageAt('/last-minute');
  assert.equal(page.title, 'Last minute vakantiepark: dit of volgend weekend weg');
  assert.match(page.body, /Eerstvolgende weekend: vr 6 nov – ma 9 nov/);
  assert.match(page.body, /Het weekend daarna: vr 13 nov – ma 16 nov/);
  assert.doesNotMatch(page.body, /4 dec/);
  const first = page.body.slice(page.body.indexOf('Eerstvolgende'), page.body.indexOf('Het weekend daarna'));
  assert.ok(first.indexOf('Gulpen') < first.indexOf('Hoogduin'), 'the 25% deal before the cheaper park without one');
  assert.match(page.body, /from=lastminute/);
  assert.match(page.body, /href="#soon-0"[^>]+>Grootste besparing/);
  assert.match(page.body, /href="#cheapest"[^>]+>Laagste totaalprijs/);
  const lowest = page.body.slice(page.body.indexOf('id="cheapest"'), page.body.indexOf('id="tips"'));
  assert.ok(lowest.indexOf('Hoogduin') < lowest.indexOf('Gulpen'), 'the cheapest park before the biggest deal');
  assert.match(first, /Gulpen[^]*data-last-minute-offer[^]*from=lastminute[^]*Hoogduin/);
  assert.match(page.body, /data-last-minute-booking hidden[^]*Vakantiepark Gulpen[^]*from=lastminutebalk/);
});

test('a brand has a list of its parks, and one per region where that is a list of its own', () => {
  const brand = pageAt('/aanbieder/landal');
  assert.equal(brand.title, 'Landal vakantieparken: alle parken met weekendprijzen');
  assert.match(brand.body, /Vakantieparken van <span[^>]*>Landal<\/span>/);
  assert.match(brand.body, /href="\/aanbieder\/landal\/limburg"/);
  assert.doesNotMatch(brand.body, /Uitjes/);
  const place = pageAt('/aanbieder/landal/limburg');
  assert.equal(place.title, 'Landal Limburg: alle parken met weekendprijzen');
  assert.match(place.body, /Landal in <span[^>]*>Limburg<\/span>/);
  assert.match(place.body, /href="\/regio\/limburg"[^>]*>.*Alle parken in Limburg/);
  assert.match(place.body, /from=aanbiederpagina/);
  assert.doesNotMatch(place.body, /Hoogduin/);
  assert.match(place.description, /vakantieparken van Landal in Limburg/);
  assert.match(pageAt('/regio/limburg').body, /href="\/aanbieder\/landal\/limburg"/);
  assert.match(pageAt('/park/vakantiepark-gulpen').body, /Meer zoals dit[^]*href="\/aanbieder\/landal\/limburg"[^>]*>.*Landal in Limburg[^]*href="\/aanbieder\/landal"[^>]*>.*Alle parken van Landal/);
  assert.match(pageAt('/parken').body, /Per aanbieder[^]*href="\/aanbieder\/landal"/);
  assert.equal(pageAt('/aanbieder/landal/nederland'), undefined, 'the same parks as the Limburg list');
  assert.ok(isPagePath('/aanbieder/roompot/zeeland') && isPagePath('/aanbieder/roompot') && !isPagePath('/aanbieder/roompot/zeeland/x'));
});

test("a park's title names its town when its name does not", () => {
  assert.match(pageAt('/park/hoogduin-b').title, / in Cadzand: /);
  assert.doesNotMatch(pageAt('/park/vakantiepark-gulpen').title, / in Gulpen/);
  assert.ok(pages.every((page) => page.title.length <= 60), 'no title is cut off in a search result');
});

test('the figures page says what the prices show, names its source and leaves out groups too small to judge', () => {
  const page = pageAt('/cijfers');
  assert.equal(page.title, 'Wanneer is een vakantiepark het goedkoopst? De cijfers');
  // There are too few prices to compare months or regions.
  assert.match(page.body, /Bij de gemeten parken kost een weekend voor 2 personen in het midden €\s\d+\./);
  assert.doesNotMatch(page.body, /Prijs per maand|Prijs per regio/);
  assert.match(page.body, /Hoe vaak is een weekend goedkoper dan normaal/);
  assert.match(page.body, /met een link naar <a href="\/cijfers"/);
  assert.match(page.body, /"@type":"Dataset"/);
  assert.ok(isPagePath('/cijfers'));
});

test('the figures use exact cent thresholds and count only prices with a park baseline', () => {
  const withBaseline = { ...gulpen, baselineCents: 10000, weekends: [
    weekend('2026-11-06', '2026-11-09', 8000, 0.2),
    weekend('2026-11-13', '2026-11-16', 9500, 0.05),
    weekend('2026-11-20', '2026-11-23', 9501, 0.05),
  ] };
  const noBaseline = { ...hoogduin, weekends: [weekend('2026-11-06', '2026-11-09', 7000, null)] };
  const { body } = buildPages({
    parks: [withBaseline, noBaseline], allParks, computedAt: '2026-10-29T06:39:10.572Z',
  }).find(({ path }) => path === '/cijfers');
  assert.match(body, /met een bekende normale prijs liggen er 67 minstens 5%.*33 van de 100 liggen er minstens 20%/);
  assert.match(body, /omvat 3 van de gemeten prijzen/);
  assert.match(body, /href="\/zo-werkt-het#normale-prijs"/);
});

test('figures scope the cheapest month and show overlapping regions and qualifying single-park brands', () => {
  const compared = Array.from({ length: 4 }, (_, index) => ({
    ...gulpen, code: `G${index}`, name: `Gelders testpark ${index}`, region: 'Gelderland (NL)',
    lat: index === 3 ? 51.8 : 52.1, lng: 5.8,
  }));
  const hof = { ...gulpen, code: 'HSN', name: 'Hof van Saksen', brand: 'hofvansaksen', region: 'Drenthe (NL)' };
  const parks = [...compared, hof].map((park) => ({
    ...park, weekends: Array.from({ length: 20 }, (_, index) => {
      const arrival = shiftDays('2026-12-04', index * 7);
      return weekend(arrival, shiftDays(arrival, 3), index < 4 ? 20000 : 30000, 0);
    }),
  }));
  const built = buildPages({
    parks, allParks: new Map(parks.map((park) => [park.code, park])), computedAt: '2026-12-01T08:00:00Z',
  });
  const { description, body } = built.find(({ path }) => path === '/cijfers');
  assert.match(body, /Van de gemeten maanden is december 2026 het goedkoopst.*€\s200/);
  assert.match(body, /4 december 2026[^<]*19 april 2027, met 100 weekendprijzen bij 5 vakantieparken/);
  assert.match(description, /Van de gemeten maanden was december 2026 het goedkoopst/);
  assert.match(body, /60 prijzen terug bij zowel de Veluwe als Gelderland/);
  assert.match(body, /href="\/regio\/gelderland"[^>]*>Gelderland<\/a>[\s\S]*?80\s*<span[^>]*>4 parken/);
  assert.match(body, /href="\/park\/hof-van-saksen"[^>]*>Hof van Saksen<\/a>[\s\S]*?20\s*<span[^>]*>1 park/);
  assert.equal(built.some(({ path }) => path === '/aanbieder/hof-van-saksen'), false);
});

test('matched price figures exclude parks missing in either month and give each remaining park equal weight', () => {
  const prices = (arrival, amounts) => amounts.map((priceCents, index) => {
    const friday = shiftDays(arrival, index * 7);
    return weekend(friday, shiftDays(friday, 3), priceCents, 0);
  });
  const parks = Array.from({ length: 10 }, (_, index) => ({
    ...gulpen,
    code: `G${index}`,
    name: `Park ${index}`,
    weekends: [
      ...prices('2027-01-08', index < 5 ? [20000, 20000, 20000, 20000] : [40000, 40000]),
      ...prices('2027-05-07', [50000, 50000]),
    ],
  }));
  parks.push({ ...hoogduin, weekends: prices('2027-01-08', [1000, 1000]) });
  const { body } = buildPages({
    parks, allParks: new Map(parks.map((park) => [park.code, park])), computedAt: '2026-12-01T08:00:00Z',
  }).find(({ path }) => path === '/cijfers');
  const matched = body.match(/<table[^>]*aria-labelledby="zelfde-parken"[\s\S]*?<\/table>/)[0];
  assert.match(body, /alleen de 10 vakantieparken mee/);
  assert.match(matched, /januari 2027<\/th>[\s\S]*?€ 300[\s\S]*?30\s*<span[^>]*>10 parken/);
  assert.match(matched, /mei 2027<\/th>[\s\S]*?€ 500[\s\S]*?20\s*<span[^>]*>10 parken/);
});

test('the last-minute page says how many parks have room and gives tips', () => {
  const page = pageAt('/last-minute');
  assert.match(page.body, /Voor vr 6 nov – ma 9 nov hebben nog 2 parken plek, waarvan 1 onder zijn normale weekendprijs\. De grootste besparing is 25% bij [^.]*Gulpen/);
  assert.match(page.body, /Zo boek je een last minute vakantiepark/);
  const tips = page.body.match(/<section aria-labelledby="tips"[\s\S]*?<\/section>/)[0];
  assert.match(tips, /<p[^>]*>Ga je liever later weg\? <a href="\/weekenden"[^>]*>Vergelijk de prijzen en beschikbaarheid van alle weekenden<\/a>\.<\/p>/);
  assert.match(tips, /<p[^>]*><a href="\/cijfers"[^>]*>Wanneer zijn vakantieparken het goedkoopst\?<\/a> Bekijk de gemeten weekendprijzen per maand en regio\.<\/p>/);
});

test('a holiday page lists the stay the parks rent out for it, cheapest first, and the park and weekend pages point to it', () => {
  const festive = {
    ...gulpen,
    facilities: [...gulpen.facilities, 'vuurwerkvrij'],
    weekends: [weekend('2026-12-25', '2026-12-28', 61000, 0.1), weekend('2027-01-08', '2027-01-11', 30000, null)],
  };
  const offer = (code, priceCents, bookingUrl = null) => ({ code, priceCents, accommodationCode: null, bookingUrl });
  const holidayStays = [
    {
      slug: 'kerst',
      arrival: '2026-12-24',
      departure: '2026-12-28',
      // A park without a page of its own is left out.
      offers: [offer('GPN', 72000, 'https://www.landal.nl/boeken?kerst'), offer('molecaten:6006', 51000, 'https://www.molecaten.nl/boek?x=1'), offer('GONE', 10000)],
    },
    { slug: 'oud-en-nieuw', arrival: '2026-12-31', departure: '2027-01-04', fetchedAt: '2026-11-18T05:57:00.000Z', offers: [offer('GPN', 64000, 'https://www.landal.nl/boeken?oud')] },
    { slug: 'hemelvaart', arrival: '2027-05-05', departure: '2027-05-10', offers: [offer('GPN', 88000, 'https://www.landal.nl/boeken?hemelvaart')] },
  ];
  const occasionsOf = ({ arrival }) => arrival === '2026-12-25' ? [{ label: 'Kerstvakantie', text: 'Het is kerstvakantie in heel Nederland.' }] : [];
  const built = buildPages({ parks: [festive, hoogduin], allParks, computedAt: '2026-11-18T06:00:00.000Z', details: { ...details, holidayStays, occasionsOf } });
  const at = (path) => built.find((page) => page.path === path);

  const christmas = at('/feestdag/kerst');
  assert.equal(christmas.title, 'Vakantiepark met kerst 2026 | Vanaf kerstavond');
  assert.match(christmas.description, /24[^]*28 december 2026[^]*€\s510 totaal/);
  assert.match(christmas.body, /style="background: linear-gradient\(160deg, #0d3b2c[^"]*; color: #ffffff"/, 'its own colours');
  assert.match(christmas.body, /<svg aria-hidden="true"[^>]*viewBox="0 0 1200 120"/, 'and its own drawing');
  assert.match(
    christmas.body,
    /2 vakantieparken hebben nog plek van kerstavond tot de maandag erna \(do 24 dec – ma 28 dec, 4 nachten\) voor 2 personen, vanaf €\s510\. Zo verhuren de meeste parken het met kerst/,
  );
  const all = christmas.body.slice(christmas.body.indexOf('Alle parken met plek'));
  assert.ok(all.indexOf('Hoogduin') < all.indexOf('Gulpen'), 'cheapest first');
  assert.match(christmas.body, /from=feestdagpagina/);
  assert.match(christmas.body, /molecaten\.nl%2Fboek/, "the provider's own link for the stay");
  assert.doesNotMatch(christmas.body, /<s /, 'no normal price to strike through');
  assert.match(christmas.body, /href="\/feestdag\/oud-en-nieuw"/);
  assert.match(christmas.body, /href="\/vakantie\/kerstvakantie">Vergelijk weekenden in de kerstvakantie<[^]*id="cheapest"/);

  const christmasBreak = at('/vakantie/kerstvakantie');
  assert.equal(christmasBreak.title, 'Vakantiepark kerstvakantie 2026 | Weekenden en totaalprijzen');
  assert.match(christmasBreak.body, /href="\/feestdag\/kerst">Bekijk het kerstverblijf vanaf kerstavond</);
  assert.match(christmasBreak.body, /Kies je weekend in de kerstvakantie[^]*href="#weekend-0">25[^]*28 december 2026[^]*€\s610[^]*id="weekend-0"/);

  const newYear = at('/feestdag/oud-en-nieuw');
  assert.equal(newYear.title, 'Oud en nieuw 2026 op een vakantiepark: parken en prijzen');
  assert.match(newYear.body, /1 vakantiepark heeft nog plek van oudejaarsdag tot de maandag erna \(do 31 dec – ma 4 jan, 4 nachten\)/);
  assert.match(newYear.body, /<\/span>Vuurwerkvrij vakantiepark<\/h2>/, 'the parks without fireworks');
  assert.match(newYear.body, /Prijs gecontroleerd op 18 november[^<]*06:57/, 'when the stay was asked');

  const ascension = at('/feestdag/hemelvaart');
  assert.match(ascension.body, /1 vakantiepark heeft nog plek van de woensdag voor Hemelvaart tot de maandag erna \(wo 5 mei – ma 10 mei\) voor 2 personen, vanaf €\s880\./);
  assert.match(ascension.body, /Het lange weekend: wo 5 mei – ma 10 mei/);
  assert.match(at('/weekenden').body, /href="\/feestdag\/hemelvaart"/);

  const park = at('/park/vakantiepark-gulpen').body;
  assert.match(park, /href="\/feestdag\/kerst" [^>]*><span aria-hidden="true">🎄<\/span> Kerst 2026<\/a><p[^>]*>do 24 dec – ma 28 dec · 4 nachten<\/p>/);
  assert.match(park, /€\s720/);
  assert.match(at('/weekend/2026-12-25').body, /href="\/feestdag\/kerst"/);
  assert.doesNotMatch(at('/weekend/2027-01-08').body, /feestdag/);
  assert.match(at('/weekenden').body, /href="\/feestdag\/oud-en-nieuw"/);
});

test('a holiday page keeps its address: before its prices are in, when no park has room, and after it', () => {
  assert.match(pageAt('/feestdag/kerst').body, /De prijzen van kerstavond tot de maandag erna \(do 24 dec – ma 28 dec, 4 nachten\) komen hier zodra we ze ophalen; nu lopen ze tot en met vr 4 dec – ma 7 dec\./);
  assert.doesNotMatch(pageAt('/weekenden').body, /href="\/feestdag\/kerst"/, 'Christmas appears once it has prices');

  const pathAt = (built, path) => built.find((page) => page.path === path);
  const holidayStays = [{ slug: 'kerst', arrival: '2026-12-24', departure: '2026-12-28', offers: [] }];
  const full = buildPages({ parks: [gulpen], allParks, computedAt: '2026-11-18T06:00:00.000Z', details: { ...details, holidayStays } });
  assert.match(pathAt(full, '/feestdag/kerst').body, /Van kerstavond tot de maandag erna \(do 24 dec – ma 28 dec, 4 nachten\) vonden we bij de parken die we volgen geen plek meer/);

  const after = buildPages({ parks: [gulpen], allParks, computedAt: '2026-12-26T06:00:00.000Z', details });
  assert.equal(pathAt(after, '/feestdag/kerst').title, 'Vakantiepark met kerst 2027 | Vanaf kerstavond');
  assert.match(pathAt(after, '/feestdag/kerst').body, /vr 24 dec – ma 27 dec, 3 nachten/);
  assert.doesNotMatch(pathAt(after, '/feestdag/kerst').body, /Zo verhuren/, 'a stay from Friday to Monday is the usual weekend');
  assert.equal(pathAt(after, '/feestdag/oud-en-nieuw').title, 'Oud en nieuw 2026 op een vakantiepark: parken en prijzen');
});

test('the spring holiday and carnival pages show their weekends, region by region, and those weekends point to them', () => {
  const february = {
    ...gulpen,
    weekends: [
      weekend('2027-02-05', '2027-02-08', 39000, null),
      weekend('2027-02-12', '2027-02-15', 45000, null),
      weekend('2027-02-19', '2027-02-22', 47000, null),
      weekend('2027-02-26', '2027-03-01', 41000, null),
    ],
  };
  const OCCASIONS = {
    '2027-02-05': [{ label: 'Carnaval', text: 'Het is carnaval: in Limburg en Brabant is het feest, elders is het juist rustig.' }],
    '2027-02-12': [{ label: 'Voorjaarsvakantie Zuid', text: 'Het is voorjaarsvakantie in regio Zuid.' }],
    '2027-02-19': [{ label: 'Voorjaarsvakantie Noord/Midden', text: 'Het is voorjaarsvakantie in regio Noord en Midden.' }],
  };
  const built = buildPages({
    parks: [february, { ...hoogduin, weekends: [{ ...weekend('2027-02-12', '2027-02-15', 33000, null), bookingUrl: null }] }],
    allParks,
    computedAt: '2026-11-18T06:00:00.000Z',
    details: { ...details, occasionsOf: ({ arrival }) => OCCASIONS[arrival] ?? [] },
  });
  const at = (path) => built.find((page) => page.path === path);

  const spring = at('/vakantie/voorjaarsvakantie');
  assert.equal(spring.title, 'Vakantiepark voorjaarsvakantie 2027: parken en prijzen');
  assert.match(spring.body, /2 vakantieparken hebben plek in 2 weekenden van vrijdag tot maandag voor 2 personen, vanaf €\s330\./);
  assert.match(spring.body, /Voorjaarsvakantie per schoolregio[^]*href="#weekend-0">12[^]*15 februari 2027[^]*regio Zuid[^]*2 parken met plek · vanaf <strong>€\s330/);
  assert.match(spring.body, /href="#weekend-1">19[^]*22 februari 2027[^]*regio Noord en Midden[^]*1 park met plek · vanaf <strong>€\s470/);
  assert.match(spring.body, /vr 12 feb – ma 15 feb[^]*>Voorjaarsvakantie Zuid</, 'each weekend says which region is free');
  assert.match(spring.body, /vr 19 feb – ma 22 feb/);
  assert.doesNotMatch(spring.body, /vr 26 feb/);
  assert.match(spring.body, /from=vakantiepagina/);

  const carnival = at('/feestdag/carnaval');
  assert.equal(carnival.title, 'Vakantiepark met carnaval 2027: parken met plek en prijzen');
  assert.match(carnival.body, /1 vakantiepark heeft nog plek van vr 5 feb – ma 8 feb voor 2 personen, vanaf €\s390\./);
  assert.match(carnival.body, /href="\/vakantie\/voorjaarsvakantie"/);

  assert.match(at('/weekend/2027-02-12').body, /href="\/vakantie\/voorjaarsvakantie"/);
  assert.match(at('/weekend/2027-02-05').body, /href="\/feestdag\/carnaval"/);
  assert.doesNotMatch(at('/weekend/2027-02-26').body, /vakantie\/|feestdag\//);
  assert.match(at('/weekenden').body, /href="\/feestdag\/carnaval"/);
  assert.match(pageAt('/vakantie/voorjaarsvakantie').body, /De prijzen voor de voorjaarsvakantie 2027 komen hier zodra we ze ophalen/);
});

test('the rounds collect the stay of each coming holiday: from its eve to the Monday after, three nights at least', () => {
  assert.deepEqual(upcomingHolidayStays('2026-11-18'), [
    { slug: 'kerst', arrival: '2026-12-24', departure: '2026-12-28' },
    { slug: 'oud-en-nieuw', arrival: '2026-12-31', departure: '2027-01-04' },
    // Easter and Whitsun: from the Friday before to the Tuesday after.
    { slug: 'pasen', arrival: '2027-03-26', departure: '2027-03-30' },
    { slug: 'pinksteren', arrival: '2027-05-14', departure: '2027-05-18' },
    // Ascension: its long weekend besides the ordinary one, from the Wednesday before to the Monday after.
    { slug: 'hemelvaart', arrival: '2027-05-05', departure: '2027-05-10' },
  ]);
  assert.deepEqual(upcomingHolidayStays('2027-01-02').slice(0, 2), [
    { slug: 'kerst', arrival: '2027-12-24', departure: '2027-12-27' },
    { slug: 'oud-en-nieuw', arrival: '2027-12-31', departure: '2028-01-03' },
  ]);
  const easterPage = pageAt('/feestdag/pasen');
  assert.equal(easterPage.title, 'Vakantiehuis met Pasen 2027 | Prijzen en beschikbaarheid');
  assert.match(easterPage.body, /26[^<]*30 maart 2027 · 4 nachten/);
  assert.match(easterPage.body, /De prijzen voor dit verblijf verschijnen zodra we ze hebben opgehaald/);
  assert.doesNotMatch(easterPage.body, /href="#cheapest"/);
  assert.match(pageAt('/weekenden').body, /href="\/feestdag\/pasen"[^>]*><span[^>]*>🐣<\/span> Vakantiehuis met Pasen 2027<\/a>/);
  assert.equal(pageAt('/feestdag/hemelvaart').title, 'Vakantiepark met Hemelvaart 2027: parken met plek en prijzen');
  assert.equal(pageAt('/vakantie/herfstvakantie').title, 'Vakantiepark herfstvakantie 2026: parken met plek en prijzen');
});

test('the Easter banner shows the dates, total price and available parks, and Alle weekenden links to it once', () => {
  const offers = [{ code: 'GPN', priceCents: 23900, bookingUrl: 'https://www.landal.nl/boeken?pasen' }];
  const holidayStays = [{ slug: 'pasen', arrival: '2027-03-26', departure: '2027-03-30', offers }];
  const easterPark = { ...gulpen, weekends: [...gulpen.weekends, weekend('2027-03-26', '2027-03-29', 20900, null)] };
  const built = buildPages({ parks: [easterPark], allParks, computedAt: '2026-11-25T06:00:00.000Z', details: { ...details, holidayStays } });
  const easter = built.find((page) => page.path === '/feestdag/pasen');
  assert.match(easter.body, /<h1[^>]*>Vakantiehuis met Pasen <span[^>]*>2027<\/span><\/h1>/);
  assert.match(easter.body, /26[^<]*30 maart 2027 · 4 nachten[^]*Vanaf €\s239 totaal[^]*Voor 2 personen, inclusief verplichte toeslagen[^]*1 vakantiepark met plek/);
  assert.match(easter.body, /href="#cheapest"[^>]*>Bekijk de goedkoopste huisjes[^]*id="cheapest"/);
  assert.match(easter.description, /Vakantiehuis met Pasen 2027\?[^]*vanaf €\s239 totaal voor 2 personen/);
  assert.doesNotMatch(easter.body, /Gebruikelijk bij dit park|€ 209/);
  assert.match(easter.body, /aria-current="page"[^>]*>4 nachten.*href="\/weekend\/2027-03-26">3 nachten/s);
  const easterWeekend = built.find(({ path }) => path === '/weekend/2027-03-26');
  assert.match(easterWeekend.body, /href="\/feestdag\/pasen"[^>]*>[^]*Vakantiehuis met Pasen · 4 nachten/);
  const weekendsBody = built.find((page) => page.path === '/weekenden').body;
  assert.equal(weekendsBody.match(/href="\/feestdag\/pasen"/g).length, 1);
  assert.match(weekendsBody, /<p[^>]*><a href="\/cijfers"[^>]*>Wanneer zijn vakantieparken het goedkoopst\?<\/a> Vergelijk/);
  const after = buildPages({ parks: [gulpen], allParks, computedAt: '2027-03-31T06:00:00.000Z', details });
  assert.match(after.find((page) => page.path === '/weekenden').body, /Vakantiehuis met Pasen 2028/);
});

test('Easter compares country medians for the exact four-night stay', () => {
  const german = { ...gulpen, code: 'DE', name: 'Duits testpark', country: 'DE', region: null };
  const parks = [gulpen, hoogduin, german];
  const offers = [
    { code: gulpen.code, priceCents: 50001 },
    { code: hoogduin.code, priceCents: 30001 },
    { code: german.code, priceCents: 45000 },
  ].map((offer) => ({ ...offer, bookingUrl: 'https://www.landal.nl/boeken?pasen' }));
  const holidayStays = [
    { arrival: '2027-03-26', departure: '2027-03-29', offers: [{ code: gulpen.code, priceCents: 10000 }] },
    { arrival: '2027-03-26', departure: '2027-03-30', offers },
  ];
  const built = buildPages({
    parks, allParks: new Map(parks.map((park) => [park.code, park])),
    computedAt: '2026-11-25T06:00:00.000Z', details: { holidayStays },
  });
  const body = built.find(({ path }) => path === '/feestdag/pasen').body;
  const section = body.match(/<section aria-labelledby="pasen-per-land"[\s\S]*?<\/section>/)[0];
  assert.match(section, /26[^<]*30 maart 2027 · 4 nachten voor 2 personen/);
  assert.match(section, /Duitsland[\s\S]*?1 park met plek[\s\S]*?Middelste prijs <strong>€ 450/);
  assert.match(section, /Nederland[\s\S]*?2 parken met plek · vanaf <strong>€ 301[\s\S]*?Middelste prijs <strong>€ 401/);
  assert.doesNotMatch(section, /€ 100/);
});

test('Rabbit Hill compares exact weekends from the four-adult overview and can show a change in cheapest park', () => {
  const rabbitHill = { ...gulpen, code: 'RHL', name: 'Vakantiepark Rabbit Hill' };
  const miggelenberg = { ...gulpen, code: 'MBG', name: 'Vakantiepark Miggelenberg' };
  const fourAdults = [
    { ...rabbitHill, weekends: [
      weekend('2026-11-06', '2026-11-09', 9900, 0),
      weekend('2026-11-13', '2026-11-16', 31700, 0),
      weekend('2026-11-20', '2026-11-23', 28700, 0),
      weekend('2026-11-27', '2026-11-30', 35700, 0),
    ] },
    { ...miggelenberg, weekends: [
      weekend('2026-11-06', '2026-11-08', 10100, 0),
      weekend('2026-11-13', '2026-11-16', 32700, 0),
      weekend('2026-11-20', '2026-11-23', 30700, 0),
      weekend('2026-11-27', '2026-11-30', 33700, 0),
    ] },
  ];
  const parkPath = '/park/vakantiepark-rabbit-hill';
  const parks = [rabbitHill, miggelenberg];
  const input = {
    parks, allParks: new Map(parks.map((park) => [park.code, park])),
    computedAt: '2026-11-05T08:00:00Z',
  };
  const page = buildPages({ ...input, details: { parksOf: (key) => key === 'a4-c0' ? fourAdults : [] } })
    .find(({ path }) => path === parkPath);
  assert.match(page.body, /id="park-intro"[^>]*>Bij Rabbit Hill.*binnenbad.*hondenbungalow.*Avonturenhof/);
  const section = page.body.match(/<section aria-labelledby="rabbit-hill-miggelenberg"[\s\S]*?<\/section>/)[0];
  assert.match(section, /voor 4 volwassenen/);
  assert.match(section, /vr 13 nov – ma 16 nov[\s\S]*?€ 317[\s\S]*?href="\/park\/vakantiepark-miggelenberg"[\s\S]*?€ 327/);
  assert.match(section, /vr 27 nov – ma 30 nov[\s\S]*?€ 357[\s\S]*?€ 337/);
  assert.doesNotMatch(section, /vr 6 nov|vr 20 nov|€ 420/);
  assert.doesNotMatch(buildPages(input).find(({ path }) => path === parkPath).body, /id="rabbit-hill-miggelenberg"/);
});

test('Alle weekenden uses comparable prices to highlight the first, cheapest and most available dates', () => {
  const parks = [
    { ...gulpen, weekends: [
      weekend('2026-11-06', '2026-11-09', 4000, null),
      weekend('2026-11-13', '2026-11-16', 11000, null),
      weekend('2026-11-20', '2026-11-23', 10000, null),
      weekend('2026-11-27', '2026-11-30', 20000, null),
      weekend('2026-12-04', '2026-12-07', 10000, null),
    ] },
    { ...hoogduin, weekends: [
      weekend('2026-11-13', '2026-11-16', 33000, null),
      weekend('2026-11-20', '2026-11-23', 48000, null),
      weekend('2026-11-27', '2026-11-30', 26000, null),
    ] },
    { ...soldOut, brand: 'landal', weekends: [weekend('2026-11-27', '2026-11-30', 62000, null)] },
  ];
  const built = buildPages({
    parks,
    allParks: new Map(parks.map((park) => [park.code, park])),
    computedAt: '2026-11-12T08:00:00Z',
  });
  const { body } = built.find(({ path }) => path === '/weekenden');
  const choices = body.match(/<section aria-labelledby="weekend-keuzes"[\s\S]*?<\/section>/)[0];
  const list = body.match(/<section aria-labelledby="weekend-prijzen"[\s\S]*?<\/section>/)[0];
  assert.match(choices, /Eerstvolgende weekend<\/span>[\s\S]*?href="\/weekend\/2026-11-13"/);
  assert.match(choices, /Goedkoopste weekend<\/span>[\s\S]*?href="\/weekend\/2026-11-20"/);
  assert.match(choices, /Meeste parken met plek<\/span>[\s\S]*?href="\/weekend\/2026-11-27"[\s\S]*?3 parken met plek/);
  assert.doesNotMatch(choices, /\/weekend\/2026-12-04/);
  assert.doesNotMatch(list, /\/weekend\/2026-11-06/);
  assert.match(list, /2026-11-13"[\s\S]*?Vanaf<\/dt><dd[^>]*>€ 110[\s\S]*?Middelste prijs<\/dt><dd[^>]*>€ 220/);
  assert.match(list, /2026-11-20"[\s\S]*?Middelste prijs<\/dt><dd[^>]*>€ 290/);
  assert.match(list, /2026-11-27"[\s\S]*?Middelste prijs<\/dt><dd[^>]*>€ 260/);
  assert.equal([...list.matchAll(/Middelste prijs<\/dt>/g)].length, 4);
});

test('Alle weekenden shows shared highlights once and keeps a useful empty state', () => {
  const render = (weekends) => buildPages({
    parks: [{ ...gulpen, weekends }], allParks: new Map([[gulpen.code, gulpen]]), computedAt: '2026-11-06T08:00:00Z',
  }).find(({ path }) => path === '/weekenden').body;
  const body = render([weekend('2026-11-06', '2026-11-09', 12300, null)]);
  const choices = body.match(/<section aria-labelledby="weekend-keuzes"[\s\S]*?<\/section>/)[0];
  assert.match(choices, /Eerstvolgende weekend[\s\S]*?Goedkoopste weekend[\s\S]*?Meeste parken met plek/);
  assert.equal([...choices.matchAll(/href="\/weekend\/2026-11-06"/g)].length, 1);
  assert.match(choices, /1 park met plek/);
  assert.match(render([]), /Voor de komende weekenden hebben we nog geen prijzen gevonden/);
});

test('Pinksteren shows the full stay and compares available parks per country before the offers', () => {
  const offers = [
    { code: 'GPN', priceCents: 41000, bookingUrl: 'https://www.landal.nl/boeken?pinksteren' },
    { code: 'SDT', priceCents: 28000, bookingUrl: 'https://www.landal.nl/boeken?pinksteren' },
    { code: 'molecaten:6006', priceCents: 32000, bookingUrl: 'https://www.molecaten.nl/boek?pinksteren' },
  ];
  const holidayStays = [{ slug: 'pinksteren', arrival: '2027-05-14', departure: '2027-05-18', offers }];
  const built = buildPages({ parks: [gulpen, hoogduin], allParks, computedAt: '2026-11-25T06:00:00.000Z', details: { ...details, holidayStays } });
  const pinksteren = built.find((page) => page.path === '/feestdag/pinksteren');
  assert.match(pinksteren.body, /14[^<]*18 mei 2027 · 4 nachten[^]*Vanaf €\s280 totaal[^]*3 vakantieparken met plek/);
  const comparison = pinksteren.body.slice(pinksteren.body.indexOf('id="pinksteren-per-land"'), pinksteren.body.indexOf('id="cheapest"'));
  assert.match(comparison, /Denemarken[^]*1 park met plek · vanaf <strong>€\s280[^]*href="\/park\/vakantiepark-sohojlandet"/);
  assert.match(comparison, /Nederland[^]*2 parken met plek · vanaf <strong>€\s320[^]*href="\/park\/hoogduin-b"/);
  assert.doesNotMatch(pageAt('/feestdag/pinksteren').body, /id="pinksteren-per-land"/);
});

test('areas people search for get a page: Texel by its villages, the Veluwe by where it lies', () => {
  const at = (code, name, city, region, lat, lng) => ({ code, provider: 'landal', name, city, region, country: 'NL', lat, lng });
  const island = [
    at('T1', 'Beach Park Texel', 'De Koog', 'Noordzee/Wadden (NL)', 53.1, 4.76),
    at('T2', 'Sluftervallei', 'De Cocksdorp', 'Noordzee/Wadden (NL)', 53.15, 4.85),
    at('T3', 'Kustpark Texel', 'De Koog', 'Noordzee/Wadden (NL)', 53.09, 4.76),
    at('A1', 'Ameland', 'Hollum', 'Noordzee/Wadden (NL)', 53.44, 5.63),
  ];
  const veluwe = [
    at('V1', 'Miggelenberg', 'Hoenderloo', 'Gelderland (NL)', 52.12, 5.87),
    at('V2', 'Rabbit Hill', 'Nieuw Milligen', 'Gelderland (NL)', 52.22, 5.78),
    at('V3', 'Coldenhove', 'Eerbeek', 'Gelderland', 52.1, 6.06),
    at('G1', 'Stroombroek', 'Braamt', 'Gelderland (NL)', 51.93, 6.25),
  ];
  const all = [...island, ...veluwe];
  const built = buildPages({
    parks: [],
    allParks: new Map(all.map((park) => [park.code, park])),
    computedAt: '2026-10-29T06:39:10.572Z',
    details: { facilitiesOf: () => ['bos'] },
  });
  const paths = built.map((page) => page.path);
  assert.ok(paths.includes('/regio/texel') && paths.includes('/regio/veluwe') && paths.includes('/regio/waddeneilanden'));
  assert.ok(!paths.includes('/regio/ameland'), 'one park is no page');
  const texel = built.find((page) => page.path === '/regio/texel');
  assert.match(texel.body, /Het grootste Waddeneiland/);
  assert.match(texel.body, />3<\/span><span[^>]*>parken</);
  assert.equal(texel.title, 'Vakantiepark Texel: alle parken met weekendprijzen');
  const veluwePage = built.find((page) => page.path === '/regio/veluwe').body;
  assert.match(veluwePage, /Miggelenberg/);
  assert.doesNotMatch(veluwePage, /Stroombroek/, 'Braamt lies in the Achterhoek, not on the Veluwe');
  // The park's own page leads to the most specific region first.
  assert.match(built.find((page) => page.path === '/park/sluftervallei').body, /Kruimelpad[^]*?\/regio\/texel/);
});

test("the family theme shows four people's prices and books for four", () => {
  const family = (code, name, facilities) => ({ code, provider: 'landal', name, city: 'Ergens', country: 'NL', lat: 52, lng: 5, facilities });
  const kids = [
    family('K1', 'Speelpark Een', ['speeltuin', 'kinderboerderij']),
    family('K2', 'Speelpark Twee', ['zwemparadijs', 'kinderclub']),
    family('K3', 'Speelpark Drie', ['speeltuin', 'peuterbad']),
    family('K4', 'Rustpark', ['speeltuin']),
  ];
  const forFour = kids.map((park) => ({ ...park, brand: 'landal', weekends: [weekend('2026-11-06', '2026-11-09', 52000, 0.1)] }));
  const built = buildPages({
    parks: [],
    allParks: new Map(kids.map((park) => [park.code, park])),
    computedAt: '2026-10-29T06:39:10.572Z',
    details: { facilitiesOf: (code) => kids.find((park) => park.code === code).facilities, parksOf: (key) => (key === 'a4-c0' ? forFour : null) },
  });
  const page = built.find((entry) => entry.path === '/thema/vakantiepark-met-kinderen');
  assert.equal(page.title, 'Vakantiepark met kinderen: laagste weekendprijzen');
  assert.match(page.body, /€\s520/);
  assert.match(page.body, /vr 6 nov – ma 9 nov · 4 personen/);
  assert.match(page.body, /party=a4-c0/);
  assert.doesNotMatch(page.body, /Rustpark/, 'one children\'s facility is not enough');
});

test('the hot tub page shows the hot tub series: its accommodation, price and booking link, and nothing without it', () => {
  const spa = (code, name) => ({ code, provider: 'landal', name, city: 'Ergens', country: 'NL', lat: 52, lng: 5 });
  const parks = [spa('H1', 'Wellnesspark Een'), spa('H2', 'Wellnesspark Twee'), spa('H3', 'Wellnesspark Drie'), spa('H4', 'Gewoon Park')];
  const withTub = parks.slice(0, 3).map((park) => ({
    ...park,
    brand: 'landal',
    accommodations: { tub4: { name: 'Wellness Lodge 4', facts: [], photos: ['https://landal.test/tub.jpg'] } },
    weekends: [weekend('2026-11-06', '2026-11-09', 61000, null, { accommodationCode: 'tub4' })],
  }));
  const build = (parksOf) =>
    buildPages({
      parks: [],
      allParks: new Map(parks.map((park) => [park.code, park])),
      computedAt: '2026-10-29T06:39:10.572Z',
      details: { facilitiesOf: () => ['bos'], parksOf },
    });
  const page = build((key) => (key === 'a2-c0-f9266.16402' ? withTub : null)).find((entry) => entry.path === '/thema/huisje-met-hottub');
  assert.equal(page.title, 'Huisje met hottub of jacuzzi: laagste weekendprijzen');
  assert.match(page.body, /Wellness Lodge 4/);
  assert.match(page.body, /src="https:\/\/landal.test\/tub.jpg"/);
  assert.match(page.body, /party=a2-c0-f9266.16402/);
  assert.doesNotMatch(page.body, /Gewoon Park/);
  assert.ok(!build(() => null).some((entry) => entry.path === '/thema/huisje-met-hottub'), 'no series, no page');
});

test('the dog page shows the pet series for two people and a pet, and books for them', () => {
  const park = (code, name) => ({ code, provider: 'landal', name, city: 'Ergens', country: 'NL', lat: 52, lng: 5 });
  const parks = [park('D1', 'Hondenpark Een'), park('D2', 'Hondenpark Twee'), park('D3', 'Hondenpark Drie')];
  const withPet = parks.map((entry) => ({ ...entry, brand: 'landal', accommodations: {}, weekends: [weekend('2026-11-06', '2026-11-09', 33000, null)] }));
  const built = buildPages({
    parks: [],
    allParks: new Map(parks.map((entry) => [entry.code, entry])),
    computedAt: '2026-10-29T06:39:10.572Z',
    details: { facilitiesOf: () => ['bos'], parksOf: (key) => (key === 'a2-c0-p1' ? withPet : null) },
  });
  const page = built.find((entry) => entry.path === '/thema/vakantiepark-met-hond');
  assert.match(page.body, /vr 6 nov – ma 9 nov · 2 personen en 1 huisdier/);
  assert.match(page.body, /party=a2-c0-p1/);
});

test('list pages put the biggest deal first, and show that weekend on the card', () => {
  const at = (code, name, weekends) => ({ code, provider: 'landal', name, city: 'Ergens', region: 'Drenthe (NL)', country: 'NL', lat: 52.8, lng: 6.5, brand: 'landal', baselineCents: 40000, facilities: ['bos'], accommodations: {}, weekends });
  const cheap = at('C1', 'Goedkoop Park', [weekend('2026-11-06', '2026-11-09', 20000, 0.04)]);
  const deal = at('C2', 'Kansjespark', [weekend('2026-11-06', '2026-11-09', 26000, 0.05), weekend('2026-11-13', '2026-11-16', 28000, 0.3)]);
  const full = at('C3', 'Vol Park', []);
  const built = buildPages({
    parks: [cheap, deal],
    allParks: new Map([cheap, deal, full].map(({ weekends, ...info }) => [info.code, info])),
    computedAt: '2026-10-29T06:39:10.572Z',
    details: { facilitiesOf: () => ['bos'] },
  });
  const body = built.find((page) => page.path === '/regio/drenthe').body;
  assert.match(body, /<option value="deal">Grootste korting<\/option>/);
  assert.doesNotMatch(body, /<div class="relative">0<\/div>/, 'no stray zero from a park without clicks');
  assert.ok(body.indexOf('Kansjespark') < body.indexOf('Goedkoop Park') && body.indexOf('Goedkoop Park') < body.indexOf('Vol Park'));
  const dealCard = body.slice(body.indexOf('Kansjespark'), body.indexOf('Goedkoop Park'));
  // The sticker sits on the photo, above the name.
  assert.ok(body.indexOf('30% voordeliger') < body.indexOf('>Landal Kansjespark<'));
  assert.match(dealCard, /€\s280/);
  assert.match(dealCard, /vr 13 nov – ma 16 nov/);
});

test('a park page always has a booking link in view: the bar with the cheapest weekend, or the park at its provider', () => {
  const priced = pageAt('/park/vakantiepark-gulpen').body;
  const bar = priced.slice(priced.lastIndexOf('sticky bottom-3'));
  assert.match(bar, /€\s300/);
  assert.match(bar, /25% voordeliger/);
  assert.match(bar, /href="\/api\/go\?url=[^"]+from=parkbalk[^"]*" target="_blank" rel="sponsored noopener"/);
  const full = pageAt('/park/vakantiepark-sohojlandet').body;
  assert.match(full, /href="\/api\/go\?url=https%3A%2F%2Fwww\.landal\.nl%2Fparken%2Fsohojlandet&#38;park=SDT&#38;from=parkbalk"/);
  assert.match(full, /Bekijk bij Landal/);
});

test('other list pages keep their best deal in view, named, with a booking link of its own', () => {
  for (const [path, source] of [
    ['/weekend/2026-11-06', 'weekendbalk'],
    ['/regio/limburg', 'regiobalk'],
    ['/land/nederland', 'regiobalk'],
    ['/parken', 'overzichtbalk'],
    ['/weekenden', 'overzichtbalk'],
  ]) {
    const body = pageAt(path).body;
    const bar = body.slice(body.lastIndexOf('sticky bottom-3'));
    assert.match(bar, /Vakantiepark Gulpen/, path);
    assert.match(bar, /25% voordeliger/, path);
    assert.match(bar, new RegExp(`from=${source}`), path);
  }
});

test('parks clicked through to often this week are marked popular, with what that means', () => {
  const built = buildPages({ parks: [gulpen, hoogduin], allParks, computedAt: '2026-10-29T06:39:10.572Z', details: { ...details, popular: new Map([['GPN', 7]]) } });
  const park = built.find((page) => page.path === '/park/vakantiepark-gulpen').body;
  assert.match(park, /Populair deze week/);
  assert.match(park, /title="Veel aangeklikt op Parkje weg in de afgelopen 7 dagen\."/);
  const quiet = built.find((page) => page.path === '/park/hoogduin-b').body;
  assert.doesNotMatch(quiet, /Populair/);
  assert.doesNotMatch(quiet, /<\/span>0<\/p>/, 'no stray zero after the rating');
  const hub = built.find((page) => page.path === '/parken').body;
  assert.match(hub, /id="popular"[^]*Vakantiepark Gulpen[^]*from=populair/);
  assert.doesNotMatch(pageAt('/parken').body, /Populair deze week/, 'no popular parks, no section');
});

test('a page while the database is out of reach says so and still links to the providers', async () => {
  const response = serveUnavailable(new Request('https://parkjeweg.test/park/x'), { stylesheet: null });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Retry-After'), '3600');
  const text = await response.text();
  assert.match(text, /Even geen prijzen/);
  assert.match(text, /href="\/api\/go\?url=https%3A%2F%2Fwww\.landal\.nl%2F&#38;from=storing" target="_blank" rel="sponsored noopener"/);
});

test('a page tells search engines its trail, ending at the page itself', () => {
  const json = pageAt('/park/vakantiepark-gulpen').body.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1];
  const items = JSON.parse(json).itemListElement;
  assert.deepEqual(items[0], { '@type': 'ListItem', position: 1, name: 'Alle parken', item: 'https://parkjeweg.nl/parken' });
  assert.equal(items.at(-1).item, undefined);
  assert.match(items.at(-1).name, /Gulpen/);
});

test('the check of the pages finds what search engines stumble over, and nothing on a sound page', async () => {
  const { auditPages } = await import('./seo.mjs');
  const text = Array(130).fill('woord').join(' ');
  const sound = { path: '/parken', title: 'Alle parken', description: 'x'.repeat(100), body: `<h1>Parken</h1><p>${text}</p><a href="/park/a">a</a><img src="a.jpg" alt="Park A" />` };
  const broken = {
    path: '/park/a',
    title: 'Een titel die veel te lang is om nog in een zoekresultaat van Google te passen',
    description: 'Kort',
    body: '<h1>A</h1><h1>B</h1><a href="/park/weg">weg</a><a href="/api/go?url=x">boek</a><a href="/zo-werkt-het">hoe</a><img src="b.jpg" /><script type="application/ld+json">{oeps</script>',
  };
  const twin = { ...sound, path: '/weekenden' };
  const audit = auditPages([sound, broken, twin], '2026-11-19T06:00:00.000Z');
  assert.equal(audit.pages, 3);
  assert.deepEqual(audit.issues.filter((issue) => issue.path === '/park/a').map((issue) => issue.kind), ['title-long', 'description-short', 'heading-count', 'link-dead', 'data-invalid', 'image-alt', 'thin']);
  assert.equal(audit.issues.find((issue) => issue.kind === 'link-dead').detail, '/park/weg');
  assert.deepEqual(audit.counts['title-double'], 2);
  assert.deepEqual(auditPages([sound, { ...broken, title: 'Park A', description: 'y'.repeat(100), body: `<h1>A</h1><p>${text}</p>` }]).issues, []);
});

test('the app points to the holidays and seasons that come first', () => {
  assert.deepEqual(upcomingOccasionLinks('2026-11-19').map((link) => link.path), ['/feestdag/kerst', '/feestdag/oud-en-nieuw', '/vakantie/kerstvakantie', '/vakantie/voorjaarsvakantie']);
  assert.deepEqual(upcomingOccasionLinks('2027-04-01', 2), [
    { path: '/feestdag/pinksteren', emoji: '🌼', label: 'Pinksteren' },
    { path: '/vakantie/meivakantie', emoji: '☀️', label: 'Meivakantie' },
  ]);
});

test('an address without a file is the app, a page with a slash too many, or not found with a status of its own', async () => {
  assert.equal(addressKind('/'), 'app');
  assert.equal(addressKind('/beheer/seo'), 'app');
  assert.deepEqual(addressKind('/weekenden/'), { redirect: '/weekenden' });
  assert.deepEqual(addressKind('/aanbieder/landal/ardennen/'), { redirect: '/regio/ardennen' });
  assert.deepEqual(addressKind('/aanbieder/landal/overijssel//'), { redirect: '/regio/overijssel' });
  assert.deepEqual(addressKind('/park/vakantiepark-gulpen//'), { redirect: '/park/vakantiepark-gulpen' });
  assert.equal(addressKind('/bestaat-niet'), 'missing');
  assert.equal(addressKind('/bestaat-niet/'), 'missing');
  assert.equal(addressKind('/beheerder'), 'missing');
  const response = serveNotFound(new Request('https://parkjeweg.nl/bestaat-niet'), { stylesheet: '/assets/index.css' });
  assert.equal(response.status, 404);
  assert.match(await response.text(), /Deze pagina bestaat niet/);
});
