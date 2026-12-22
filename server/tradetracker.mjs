import { isTestReference } from './affiliate.mjs';
import { CAMPAIGNS, CLICK_PERIODS, clickDay, clickWindow } from './clicks.mjs';
// TradeTracker's own figures for the admin's Klikken page: which clicks became a booking and what they pay. Read from
// its affiliate web service (SOAP) with the account's customer ID and passphrase (TRADETRACKER_CUSTOMER_ID and
// TRADETRACKER_PASSPHRASE, scripts/setup-tradetracker.sh). Node only: the rounds run it.

const ENDPOINT = 'https://ws.tradetracker.com/soap/affiliate';
const DAY_MS = 24 * 60 * 60 * 1000;
// A booking is assessed weeks after the stay, so the list looks back far.
const KEPT_DAYS = 180;
const REPORT_DAYS = 30;
const SITE_ID = '520731';
const MOST = 500;
// The account may hold other sites; only this one's figures belong here.
const SITE_HOST = 'parkjeweg.nl';

const escapeXml = (value) => String(value).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
const unescapeXml = (value) =>
  value.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, name) =>
    name[0] === '#' ? String.fromCodePoint(name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))) : { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name.toLowerCase()],
  );

/**
 * The answer's XML as nested objects: an element with children becomes an object, a repeated name (the `item`s of a
 * list) an array, and text a string. Attributes and namespace prefixes are dropped.
 */
export function parseXml(xml) {
  const root = { children: {} };
  const open = [root];
  for (const [, closing, name, selfClosing, text] of xml.matchAll(/<(\/)?([\w:.-]+)[^>]*?(\/)?>|([^<]+)/g)) {
    const current = open.at(-1);
    if (text !== undefined) {
      if (text.trim()) current.text = (current.text ?? '') + unescapeXml(text);
    } else if (closing) {
      open.pop();
    } else if (name[0] !== '?') {
      const node = { children: {} };
      const key = name.replace(/^.*:/, '');
      (current.children[key] ??= []).push(node);
      if (!selfClosing) open.push(node);
    }
  }
  const valueOf = (node) => {
    const names = Object.keys(node.children);
    if (!names.length) return node.text ?? null;
    return Object.fromEntries(names.map((name) => [name, name === 'item' ? node.children[name].map(valueOf) : valueOf(node.children[name].at(-1))]));
  };
  return valueOf(root);
}

/** One call of the web service; `session` is the cookie `signIn` returned. */
async function call(operation, parameters, { session = '', fetcher = fetch } = {}) {
  const response = await fetcher(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"${ENDPOINT}/${operation}"`, ...(session && { Cookie: session }) },
    body: `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns1="${ENDPOINT}"><soapenv:Body><ns1:${operation}>${parameters}</ns1:${operation}></soapenv:Body></soapenv:Envelope>`,
  });
  const body = parseXml(await response.text())?.Envelope?.Body ?? {};
  if (!response.ok || body.Fault) throw new Error(`TradeTracker ${operation}: ${String(body.Fault?.faultstring ?? response.status).slice(0, 200)}`);
  return { response, answer: body[`${operation}Response`] ?? {} };
}

/** Signs in and returns the session cookie the other calls need. */
export async function signIn({ customerId, passphrase }, { fetcher = fetch } = {}) {
  const { response } = await call(
    'authenticate',
    `<customerID>${escapeXml(customerId)}</customerID><passphrase>${escapeXml(passphrase)}</passphrase><sandbox>false</sandbox><locale>nl_NL</locale><demo>false</demo>`,
    { fetcher },
  );
  const session = response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ');
  if (!session) throw new Error('TradeTracker authenticate: no session');
  return session;
}

const items = (list) => (Array.isArray(list?.item) ? list.item : []);
const amount = (value) => (value == null ? null : Number(value));

/** The account's sites: the ones the reports are per. */
export const ownSites = (sites) => sites.filter((site) => {
  try {
    return site.id === SITE_ID && new URL(site.url).hostname.replace(/^www[.]/, '') === SITE_HOST;
  } catch {
    return false;
  }
});

export async function affiliateSites(session, { fetcher = fetch } = {}) {
  const { answer } = await call('getAffiliateSites', '<options><excludeInfo>true</excludeInfo></options>', { session, fetcher });
  return items(answer.affiliateSites).map((site) => ({ id: site.ID, name: site.name, url: site.URL ?? '' }));
}

/**
 * A site's leads and sales registered since `from`, newest first. Without the visitor's IP address: the admin has no
 * use for it.
 */
export async function conversions(session, siteId, from, { fetcher = fetch } = {}) {
  const { answer } = await call(
    'getConversionTransactions',
    `<affiliateSiteID>${escapeXml(siteId)}</affiliateSiteID><options><registrationDateFrom>${escapeXml(from)}</registrationDateFrom><limit>${MOST}</limit><sort>registrationDate</sort><sortDirection>descending</sortDirection></options>`,
    { session, fetcher },
  );
  return items(answer.conversionTransactions).map((entry) => ({
    id: entry.ID,
    campaign: entry.campaign?.name ?? '',
    product: entry.campaignProduct?.name ?? '',
    reference: entry.reference ?? '',
    type: entry.transactionType,
    status: entry.transactionStatus,
    commission: amount(entry.commission) ?? 0,
    orderAmount: amount(entry.orderAmount),
    currency: entry.currency ?? 'EUR',
    registeredAt: entry.registrationDate,
    assessedAt: entry.assessmentDate ?? null,
    clickedAt: entry.originatingClickDate ?? null,
    rejection: entry.rejectionReason ?? null,
    paidOut: entry.paidOut === 'true',
  }));
}

/** Per campaign what TradeTracker itself counted between two days: its clicks, leads, sales and commission. */
export async function campaignReport(session, siteId, from, to, { fetcher = fetch } = {}) {
  const { answer } = await call('getReportCampaign', `<affiliateSiteID>${escapeXml(siteId)}</affiliateSiteID><options><dateFrom>${from}</dateFrom><dateTo>${to}</dateTo></options>`, { session, fetcher });
  if (Object.hasOwn(answer, 'reportCampaign') === false) {
    throw new Error('TradeTracker returned no campaign report');
  }
  return items(answer.reportCampaign)
    .map(({ campaign, reportData: data }) => ({
      campaign: campaign?.name ?? '',
      id: campaign?.ID,
      overall: amount(data?.overallClickCount),
      clicks: amount(data?.uniqueClickCount) ?? 0,
      leads: amount(data?.leadCount) ?? 0,
      sales: amount(data?.saleCount) ?? 0,
      commission: amount(data?.totalCommission) ?? 0,
    }))
    .filter((row) => row.overall || row.clicks || row.leads || row.sales || row.commission);
}

/** The key from the account, or null when the rounds have none. */
export function tradeTrackerAccount(env = process.env) {
  const customerId = env.TRADETRACKER_CUSTOMER_ID?.trim();
  const passphrase = env.TRADETRACKER_PASSPHRASE?.trim();
  return customerId && passphrase ? { customerId, passphrase } : null;
}

const providerByCampaign = new Map(Object.entries(CAMPAIGNS).map(([provider, campaign]) => [campaign.id, provider]));

// Only retain the details of explicitly tagged tests. The reference report itself may lag for weeks.
function clickRecord(entry) {
  const provider = providerByCampaign.get(entry.campaign?.ID);
  const at = entry.registrationDate;
  if (provider === undefined) {
    return null;
  }
  if (Number.isFinite(Date.parse(at)) === false || entry.ID === null || entry.ID === undefined) {
    throw new Error('TradeTracker returned an incomplete click');
  }
  const reference = isTestReference(entry.reference) ? entry.reference.slice(0, 100) : null;
  return { provider, at, day: clickDay(at), reference, status: entry.transactionStatus };
}

async function networkClicks(session, siteId, now, fetcher) {
  const from = clickWindow(Math.max(...CLICK_PERIODS), now).since;
  const to = new Date(now).toISOString();
  const dates = `<registrationDateFrom>${from}</registrationDateFrom><registrationDateTo>${to}</registrationDateTo>`;
  const records = new Map();
  for (let offset = 0; offset < 50000; offset += MOST) {
    const page = `<limit>${MOST}</limit><offset>${offset}</offset><sort>registrationDate</sort><sortDirection>descending</sortDirection>`;
    const { answer } = await call('getClickTransactions',
      `<affiliateSiteID>${escapeXml(siteId)}</affiliateSiteID><options>${dates}${page}</options>`, { session, fetcher });
    if (answer.clickTransactions !== null && Array.isArray(answer.clickTransactions?.item) === false) {
      throw new Error('TradeTracker returned no click list');
    }
    const rows = items(answer.clickTransactions);
    for (const entry of rows) {
      records.set(entry.ID, clickRecord(entry));
    }
    if (rows.length < MOST) {
      return [...records.values()].filter(row => row !== null);
    }
  }
  throw new Error('TradeTracker click list incomplete');
}

// Never deduct a test from an unrelated real click while the two reports are catching up.
function commercialCounts(row, records, provider, start, to) {
  const overall = row === undefined ? 0 : row.overall;
  const matching = records.filter(r => r.provider === provider && r.day >= start && r.day <= to);
  const tests = matching.filter(r => r.reference !== null);
  if (tests.length === 0) {
    return { start, overall, unique: row?.clicks ?? 0 };
  }
  const accepted = matching.filter(r => r.status === 'accepted');
  const included = overall === matching.length ? matching : accepted;
  if (overall !== included.length) {
    return { start, overall: null, unique: null, reconciling: true };
  }
  const clean = included.filter(r => r.reference === null).length;
  // A test and a genuine click can share the same unique visitor. Don't invent a corrected unique count.
  return { start, overall: clean, unique: clean === 0 ? 0 : null };
}

// The network reports whole dates. Reuse identical ranges across campaigns and periods.
async function clickReports(session, siteId, now, fetcher, records) {
  const ranges = new Map();
  const periods = {};
  for (const days of CLICK_PERIODS) {
    const { from, to } = clickWindow(days, now);
    const providers = {};
    for (const [provider, campaign] of Object.entries(CAMPAIGNS)) {
      if (Date.parse(campaign.since) > now) {
        continue;
      }
      const start = [from, clickDay(campaign.since)].sort().at(-1);
      if (ranges.has(start) === false) {
        ranges.set(start, await campaignReport(session, siteId, start, to, { fetcher }));
      }
      const row = ranges.get(start).find(entry => entry.id === campaign.id);
      providers[provider] = commercialCounts(row, records, provider, start, to);
    }
    periods[days] = { from, to, providers };
  }
  return periods;
}

/** Only replace the last successful snapshot after every requested period has been read. */
export async function updateAffiliateSales(db, account, { fetcher = fetch, now = Date.now() } = {}) {
  const session = await signIn(account, { fetcher });
  const [site] = ownSites(await affiliateSites(session, { fetcher }));
  if (site === undefined) {
    throw new Error('TradeTracker could not find the Parkjeweg site');
  }
  const since = new Date(now - KEPT_DAYS * DAY_MS).toISOString().slice(0, 19);
  const transactions = await conversions(session, site.id, since, { fetcher });
  const records = await networkClicks(session, site.id, now, fetcher);
  const tests = records.filter(record => record.reference !== null);
  const periods = await clickReports(session, site.id, now, fetcher, records);
  // Keep the previous 30-day field for dashboards already open during rollout.
  const report = Object.entries(periods[REPORT_DAYS].providers).map(([campaign, row]) => ({ campaign, clicks: row.unique }));
  await db.saveAffiliateSales({ checkedAt: new Date(now).toISOString(), reportDays: REPORT_DAYS, transactions, report, periods, tests });
  return transactions.length;
}

const dashed = (text) => text.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Each booking with the park and the place on the site its click came from. The link carries them as one note,
 * "<park code>-<place>" with only letters, digits and dashes left (affiliateUrl), so the park is found by its code
 * written the same way.
 */
export function withClickOrigin(transactions, parks) {
  const byNote = new Map(parks.map((park) => [dashed(park.code), park]));
  return transactions.map((entry) => {
    const cut = entry.reference.lastIndexOf('-');
    const park = byNote.get(entry.reference.slice(0, Math.max(cut, 0))) ?? byNote.get(entry.reference);
    return { ...entry, parkCode: park?.code ?? null, parkName: park?.name ?? null, source: park && cut > 0 && byNote.get(entry.reference) !== park ? entry.reference.slice(cut + 1) : null };
  });
}
