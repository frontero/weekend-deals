import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseXml, tradeTrackerAccount, updateAffiliateSales, withClickOrigin } from './tradetracker.mjs';

const envelope = (operation, inner) =>
  `<?xml version="1.0" encoding="UTF-8"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns1="https://ws.tradetracker.com/soap/affiliate"><SOAP-ENV:Body><ns1:${operation}Response>${inner}</ns1:${operation}Response></SOAP-ENV:Body></SOAP-ENV:Envelope>`;

const ANSWERS = {
  authenticate: '',
  getAffiliateSites: '<affiliateSites SOAP-ENC:arrayType="ns1:AffiliateSite[1]"><item xsi:type="ns1:AffiliateSite"><ID xsi:type="xsd:nonNegativeInteger">520731</ID><name>Parkje weg</name><URL>https://parkjeweg.nl</URL></item><item><ID>9</ID><name>Andere site</name><URL>https://example.com</URL></item></affiliateSites>',
  getConversionTransactions: `<conversionTransactions><item>
    <ID>901</ID><campaign><ID>30138</ID><name>TopParken.nl</name><URL>https://www.topparken.nl</URL><info xsi:nil="true"/></campaign>
    <affiliateSite><ID>520731</ID><name>Parkje weg</name></affiliateSite><campaignProduct><ID>1</ID><name>Boeking</name></campaignProduct>
    <reference>TP-12-kaartje</reference><transactionType>sale</transactionType><transactionStatus>pending</transactionStatus>
    <description xsi:nil="true"/><currency>EUR</currency><commission>14.85</commission><orderAmount>297.00</orderAmount><IP>203.0.113.9</IP>
    <registrationDate>2026-11-23T20:14:05</registrationDate><assessmentDate xsi:nil="true"/><originatingClickDate>2026-11-23T19:58:00</originatingClickDate>
    <rejectionReason xsi:nil="true"/><paidOut>false</paidOut>
    <affiliateSitesPaidOut><affiliateSites><item><affiliateSiteID>520731</affiliateSiteID><paidOut>false</paidOut></item></affiliateSites></affiliateSitesPaidOut>
  </item></conversionTransactions>`,
  getClickTransactions: '<clickTransactions/>',
  getReportCampaign: `<reportCampaign><item><campaign><ID>30138</ID><name>TopParken.nl &amp; co</name></campaign><reportData><overallClickCount>19</overallClickCount><uniqueClickCount>12</uniqueClickCount><leadCount>0</leadCount><saleCount>1</saleCount><totalCommission>14.85</totalCommission></reportData></item>
    <item><campaign><ID>2</ID><name>Stil</name></campaign><reportData><uniqueClickCount>0</uniqueClickCount><leadCount>0</leadCount><saleCount>0</saleCount><totalCommission>0</totalCommission></reportData></item></reportCampaign>`,
};

function service(calls) {
  return async (url, { headers, body }) => {
    const operation = headers.SOAPAction.slice(1, -1).split('/').at(-1);
    calls.push({ operation, cookie: headers.Cookie, body });
    return new Response(envelope(operation, ANSWERS[operation]), { headers: operation === 'authenticate' ? { 'Set-Cookie': 'PHPSESSID=abc123; path=/; secure' } : {} });
  };
}

test('reads the bookings and the report of every site, signed in once, and keeps no IP address', async () => {
  const calls = [];
  let saved;
  const read = await updateAffiliateSales({ saveAffiliateSales: async (state) => (saved = state) }, { customerId: '77', passphrase: 'p<&ss' }, { fetcher: service(calls), now: Date.parse('2026-11-24T10:00:00Z') });
  assert.equal(read, 1);
  assert.deepEqual(calls.map((entry) => entry.operation), ['authenticate', 'getAffiliateSites', 'getConversionTransactions', 'getClickTransactions', 'getReportCampaign']);
  assert.match(calls[0].body, /<customerID>77<\/customerID><passphrase>p&lt;&amp;ss<\/passphrase>/);
  assert.equal(calls[0].cookie, undefined);
  assert.ok(calls.slice(1).every((entry) => entry.cookie === 'PHPSESSID=abc123'));
  assert.match(calls[2].body, /<affiliateSiteID>520731<\/affiliateSiteID><options><registrationDateFrom>2026-05-28T10:00:00</);
  assert.match(calls[4].body, /<dateFrom>2026-11-24<\/dateFrom><dateTo>2026-11-24<\/dateTo>/);
  assert.deepEqual(saved.transactions, [
    {
      id: '901',
      campaign: 'TopParken.nl',
      product: 'Boeking',
      reference: 'TP-12-kaartje',
      type: 'sale',
      status: 'pending',
      commission: 14.85,
      orderAmount: 297,
      currency: 'EUR',
      registeredAt: '2026-11-23T20:14:05',
      assessedAt: null,
      clickedAt: '2026-11-23T19:58:00',
      rejection: null,
      paidOut: false,
    },
  ]);
  assert.deepEqual(saved.periods[30].providers, { topparken: { start: '2026-11-24', overall: 19, unique: 12 } });
  assert.equal(saved.periods[7].from, '2026-11-18');
  assert.equal(saved.periods[30].from, '2026-10-26');
  assert.equal(saved.periods[90].from, '2026-08-27');
  assert.doesNotMatch(JSON.stringify(saved), /203\.0\.113/);
});

test('a refusal says what TradeTracker answered, and nothing is stored', async () => {
  const fault = async () =>
    new Response('<SOAP-ENV:Envelope><SOAP-ENV:Body><SOAP-ENV:Fault><faultcode>SOAP-ENV:Client</faultcode><faultstring>Invalid credentials</faultstring></SOAP-ENV:Fault></SOAP-ENV:Body></SOAP-ENV:Envelope>', { status: 500 });
  await assert.rejects(updateAffiliateSales({ saveAffiliateSales: () => assert.fail('stored') }, { customerId: '1', passphrase: 'x' }, { fetcher: fault }), /TradeTracker authenticate: Invalid credentials/);
});

test('an empty list is no bookings, and a list keeps its order', () => {
  assert.deepEqual(parseXml('<a><list/><n>1</n></a>'), { a: { list: null, n: '1' } });
  assert.deepEqual(parseXml('<l><item><v>1</v></item><item><v>2</v></item></l>').l.item, [{ v: '1' }, { v: '2' }]);
});

test('a booking is traced to the park and the place on the site of its click', () => {
  const parks = [{ code: 'TP-12', name: 'Résidence Lage Vuursche' }, { code: 'mol_kust', name: 'Molecaten Kust' }];
  const [known, underscored, bare, unknown] = withClickOrigin(
    [{ reference: 'TP-12-kaartje' }, { reference: 'mol-kust-lastminutebalk' }, { reference: 'TP-12' }, { reference: 'topparken-test-proef' }],
    parks,
  );
  assert.deepEqual([known.parkName, known.source], ['Résidence Lage Vuursche', 'kaartje']);
  assert.deepEqual([underscored.parkCode, underscored.source], ['mol_kust', 'lastminutebalk']);
  assert.deepEqual([bare.parkCode, bare.source], ['TP-12', null]);
  assert.deepEqual([unknown.parkCode, unknown.source], [null, null]);
});

test('without both the customer ID and the passphrase there is no account', () => {
  assert.equal(tradeTrackerAccount({ TRADETRACKER_CUSTOMER_ID: '1' }), null);
  assert.deepEqual(tradeTrackerAccount({ TRADETRACKER_CUSTOMER_ID: ' 1 ', TRADETRACKER_PASSPHRASE: 'abc\n' }), { customerId: '1', passphrase: 'abc' });
});

test('the 7, 30 and 90 day snapshots reuse activation dates and match by campaign ID', async () => {
  const calls = [];
  let snapshot;
  const now = Date.parse('2026-12-22T11:00:00Z');
  await updateAffiliateSales({ saveAffiliateSales: async value => { snapshot = value; } },
    { customerId: '77', passphrase: 'key' }, { fetcher: service(calls), now });
  assert.equal(calls.filter(c => c.operation === 'getReportCampaign').length, 3);
  assert.equal(snapshot.periods[7].providers.topparken.start, '2026-12-16');
  assert.equal(snapshot.periods[30].providers.topparken.start, '2026-11-24');
  assert.equal(snapshot.periods[90].providers.landal.start, '2026-12-22');
  assert.equal(snapshot.periods[30].providers.molecaten.overall, 0);
  assert.equal(snapshot.periods[30].providers.topparken.overall, 19);
});

test('missing website or report does not replace the previous snapshot with zeros', async () => {
  for (const op of ['getAffiliateSites', 'getClickTransactions', 'getReportCampaign']) {
    const fetcher = async (url, options) => {
      if (options.headers.SOAPAction.includes(op)) {
        return new Response(envelope(op, ''));
      }
      return service([])(url, options);
    };
    await assert.rejects(updateAffiliateSales({ saveAffiliateSales: () => assert.fail('stored') },
      { customerId: '77', passphrase: 'key' }, { fetcher, now: Date.parse('2026-12-22T11:00:00Z') }), /TradeTracker/);
  }
});

const testReference = 'topparken-1534-test-pjw-20261222';
const transaction = (id, reference, status = 'accepted', at = '2026-12-22T12:12:57+01:00') => `<item>
  <ID>${id}</ID><campaign><ID>30138</ID></campaign><reference>${reference}</reference>
  <registrationDate>${at}</registrationDate><transactionStatus>${status}</transactionStatus>
  <refererURL>https://private.example/</refererURL></item>`;

async function withTests(entries, raw) {
  let snapshot;
  const fetcher = async (url, options) => {
    const op = options.headers.SOAPAction.slice(1, -1).split('/').at(-1);
    if (op === 'getClickTransactions') {
      return new Response(envelope(op, '<clickTransactions>' + entries.join('') + '</clickTransactions>'));
    }
    if (op === 'getReportCampaign') {
      return new Response(envelope(op, ANSWERS[op].replace('>19<', '>' + raw + '<')));
    }
    return service([])(url, options);
  };
  await updateAffiliateSales({ saveAffiliateSales: async value => { snapshot = value; } },
    { customerId: '77', passphrase: 'key' }, { fetcher, now: Date.parse('2026-12-22T13:00:00Z') });
  return snapshot;
}

test('the accepted TopParken test is displayed separately, deduplicated and excluded from every click period', async () => {
  const entry = transaction(1, testReference);
  const data = await withTests([entry, entry], 1);
  assert.equal(data.tests.length, 1);
  assert.equal(data.tests[0].reference, testReference);
  assert.equal(data.tests[0].status, 'accepted');
  assert.equal(data.tests[0].provider, 'topparken');
  for (const days of [7, 30, 90]) {
    assert.equal(data.periods[days].providers.topparken.overall, 0);
    assert.equal(data.periods[days].providers.topparken.unique, 0);
  }
  assert.doesNotMatch(JSON.stringify(data), /private.example/);
});

test('mixed reports retain real clicks, never guess unique visitors and handle reporting delays', async () => {
  const records = [transaction(1, testReference), transaction(2, 'testpark-77-kaartje')];
  const data = await withTests(records, 2);
  assert.equal(data.tests.length, 1);
  assert.equal(data.periods[7].providers.topparken.overall, 1);
  assert.equal(data.periods[7].providers.topparken.unique, null);
  const delayed = await withTests(records, 1);
  assert.equal(delayed.periods[7].providers.topparken.overall, null);
  assert.equal(delayed.periods[7].providers.topparken.reconciling, true);
  const rejected = await withTests([transaction(1, testReference, 'rejected'), records[1]], 1);
  assert.equal(rejected.periods[7].providers.topparken.overall, 1);
  assert.equal(rejected.tests[0].status, 'rejected');
});
