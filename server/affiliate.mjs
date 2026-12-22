// Where a click on a provider's link goes: the provider's own site, through its affiliate link once one is set.
// No Node imports: the cloud app redirects from here too.

// The sites a tracked link may lead to. Anything else would make /api/go an open redirect.
const PROVIDER_DOMAINS = {
  'landal.nl': 'landal',
  'hofvansaksen.nl': 'landal',
  'topparken.nl': 'topparken',
  'molecaten.nl': 'molecaten',
};

/** The provider an https link belongs to, or null for any other site. */
export function providerOfUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const domain = Object.keys(PROVIDER_DOMAINS).find((name) => parsed.hostname === name || parsed.hostname.endsWith(`.${name}`));
  return domain ? PROVIDER_DOMAINS[domain] : null;
}

// TradeTracker needs the entire relative destination, including Landal's #filter or Molecaten's
// #searchState. Hof van Saksen has its own domain and needs an absolute destination.
function tradeTrackerDestination(provider, page) {
  if (provider !== 'landal' && provider !== 'molecaten') {
    return page.pathname + page.search;
  }
  if (page.username !== '' || page.password !== '' || page.pathname.startsWith('//')) {
    return null;
  }
  if (provider === 'landal' && page.origin === 'https://www.hofvansaksen.nl') {
    return page.href;
  }
  if (page.origin !== `https://www.${provider}.nl`) {
    return null;
  }
  if (provider === 'molecaten' && /^\/tradetracker(?:\/|$)/i.test(page.pathname)) {
    return null;
  }
  return page.pathname + page.search + page.hash;
}

export const affiliateReference = (text) => text.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);

// Reserved, explicit marker. Never infer a test from a park name containing 'test'.
export const isTestReference = (reference) => /(?:^|-)test-pjw(?:-|$)|^(?:landal|molecaten|topparken)-test-proef$/i.test(reference ?? '');

/**
 * @param templates per provider, the affiliate network's deep link with `{url}` where the encoded provider page goes,
 *   e.g. { "landal": "https://network.example/c/?si=1&li=2&dl={url}" }, or `{path}` for a network that links on the
 *   provider's own domain and takes only the page's path, as TradeTracker does:
 *   "https://www.topparken.nl/tt/?tt=1_12_3_{ref}&r={path}". `{ref}` is where the click came from, for the network's
 *   own reports. A provider without a template gets its plain link.
 * @param reference a short note on the click (the park and the place on the site); only letters, digits and dashes go out
 */
export function affiliateUrl(provider, url, templates = {}, reference = '') {
  const template = templates[provider];
  if (typeof template !== 'string' || /\{(url|path)\}/.test(template) === false) {
    return url;
  }
  const destination = template.includes('{path}') ? tradeTrackerDestination(provider, new URL(url)) : '';
  if (destination === null) {
    return url;
  }
  const note = affiliateReference(reference);
  return template
    .replaceAll('{url}', encodeURIComponent(url))
    .replaceAll('{path}', encodeURIComponent(destination))
    .replaceAll('{ref}', note);
}

/** The templates from the AFFILIATE_LINKS setting (JSON); none when it is missing or unreadable. */
export function parseAffiliateLinks(json) {
  try {
    const value = JSON.parse(json || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}
