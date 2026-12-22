import { visitEvidence } from './click-behavior.mjs';
import { clickSummary } from './clicks.mjs';
import { FEATURE_PARTIES, groupKey, STANDARD_PARTIES } from '../shared/party.mjs';
import { clampSettings, DEFAULT_SETTINGS } from './settings.mjs';

const INDEX_REQUEST_PREFIX = 'googleIndexRequest:';
const GOOGLEBOT_CRAWL_PREFIX = 'cloudflareGooglebot:';
const SEO_CRAWL_DAY_PREFIX = 'seoCrawlDay:';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS parks (
    code TEXT PRIMARY KEY,
    provider TEXT NOT NULL DEFAULT 'landal',
    name TEXT NOT NULL,
    region TEXT,
    city TEXT,
    country TEXT,
    url TEXT,
    prices_url TEXT,
    review_score REAL,
    image_url TEXT,
    lat REAL,
    lng REAL,
    brand_code TEXT
  );
  CREATE TABLE IF NOT EXISTS google_ratings (
    park_code TEXT PRIMARY KEY,
    place_id TEXT,
    place_name TEXT,
    rating REAL,
    rating_count INTEGER,
    maps_url TEXT,
    fetched_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS scans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_key TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    error TEXT
  );
  CREATE TABLE IF NOT EXISTS prices (
    scan_id INTEGER NOT NULL REFERENCES scans (id),
    park_code TEXT NOT NULL REFERENCES parks (code),
    arrival TEXT NOT NULL,
    departure TEXT NOT NULL,
    price_cents INTEGER NOT NULL,
    accommodation_code TEXT,
    booking_url TEXT,
    PRIMARY KEY (scan_id, park_code, arrival)
  );
  CREATE TABLE IF NOT EXISTS facilities (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    group_name TEXT NOT NULL,
    kind TEXT NOT NULL,
    any_of INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS park_facilities (
    park_code TEXT NOT NULL,
    facility_id TEXT NOT NULL,
    PRIMARY KEY (park_code, facility_id)
  );
  CREATE TABLE IF NOT EXISTS park_facility_names (
    park_code TEXT NOT NULL,
    name TEXT NOT NULL,
    PRIMARY KEY (park_code, name)
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS accommodations (
    park_code TEXT NOT NULL,
    code TEXT NOT NULL,
    name TEXT,
    url TEXT,
    facts TEXT NOT NULL,
    photos TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (park_code, code)
  );
  CREATE TABLE IF NOT EXISTS parties (
    group_key TEXT PRIMARY KEY,
    party TEXT NOT NULL,
    standard INTEGER NOT NULL DEFAULT 0,
    used_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS alerts (
    id TEXT PRIMARY KEY,
    topic TEXT NOT NULL,
    party_key TEXT NOT NULL,
    search TEXT NOT NULL,
    query TEXT NOT NULL,
    label TEXT NOT NULL,
    primed INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS alert_deliveries (
    alert_id TEXT NOT NULL,
    park_code TEXT NOT NULL,
    arrival TEXT NOT NULL,
    price_cents INTEGER NOT NULL,
    told_at TEXT NOT NULL,
    PRIMARY KEY (alert_id, park_code, arrival)
  );
  CREATE TABLE IF NOT EXISTS scan_changes (
    scan_id INTEGER PRIMARY KEY,
    previous_scan_id INTEGER,
    summary TEXT NOT NULL,
    stats TEXT
  );
  -- Prices are read per round, through their primary key. Two more indexes cost a write per price each.
  DROP INDEX IF EXISTS prices_by_weekend;
  DROP INDEX IF EXISTS prices_by_park;
  CREATE INDEX IF NOT EXISTS scans_by_group ON scans (group_key);
  CREATE INDEX IF NOT EXISTS scans_by_start ON scans (started_at);
  -- Per party size, weekend, park and accommodation: its latest price and how its price went over all rounds, kept
  -- up to date with each price saved. The screen reads this instead of every round's prices again.
  CREATE TABLE IF NOT EXISTS price_stats (
    group_key TEXT NOT NULL,
    arrival TEXT NOT NULL,
    park_code TEXT NOT NULL,
    -- Empty when the provider names none, as part of the key.
    accommodation_code TEXT NOT NULL,
    departure TEXT NOT NULL,
    price_cents INTEGER NOT NULL,
    booking_url TEXT,
    scan_id INTEGER NOT NULL,
    observed_at TEXT NOT NULL,
    first_cents INTEGER NOT NULL,
    first_observed_at TEXT NOT NULL,
    observations INTEGER NOT NULL,
    total_cents INTEGER NOT NULL,
    highest_cents INTEGER NOT NULL,
    lowest_cents INTEGER NOT NULL,
    -- Since when the latest price holds, and the price before it.
    since_at TEXT NOT NULL,
    previous_cents INTEGER,
    PRIMARY KEY (group_key, arrival, park_code, accommodation_code)
  ) WITHOUT ROWID;
  -- Per party size, weekend and provider: how many parks it offered in its first and in its latest round.
  CREATE TABLE IF NOT EXISTS weekend_availability (
    group_key TEXT NOT NULL,
    arrival TEXT NOT NULL,
    provider TEXT NOT NULL,
    first_scan_id INTEGER NOT NULL,
    first_at TEXT NOT NULL,
    first_count INTEGER NOT NULL,
    latest_scan_id INTEGER NOT NULL,
    latest_at TEXT NOT NULL,
    latest_count INTEGER NOT NULL,
    PRIMARY KEY (group_key, arrival, provider)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS watch_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL UNIQUE,
    summary TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS watch_changes (
    run_id INTEGER NOT NULL REFERENCES watch_runs (id),
    provider TEXT NOT NULL,
    park TEXT NOT NULL,
    accommodation TEXT NOT NULL,
    arrival TEXT NOT NULL,
    old_cents INTEGER NOT NULL,
    new_cents INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS clicks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    provider TEXT NOT NULL,
    park_code TEXT,
    arrival TEXT,
    source TEXT,
    party_key TEXT,
    visitor TEXT,
    tracking TEXT
  );
  CREATE TABLE IF NOT EXISTS search_stats (
    day TEXT NOT NULL,
    path TEXT NOT NULL,
    query TEXT NOT NULL,
    clicks INTEGER NOT NULL,
    impressions INTEGER NOT NULL,
    position REAL NOT NULL,
    PRIMARY KEY (day, path, query)
  );
  CREATE TABLE IF NOT EXISTS page_index (
    path TEXT PRIMARY KEY,
    verdict TEXT NOT NULL,
    coverage TEXT NOT NULL,
    last_crawl TEXT,
    checked_at TEXT NOT NULL,
    last_indexed_at TEXT,
    index_lost_at TEXT
  );
  CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    found TEXT NOT NULL,
    path TEXT NOT NULL,
    comment TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admin_stats (
    group_key TEXT PRIMARY KEY,
    computed_at TEXT NOT NULL,
    data BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS overviews (
    group_key TEXT PRIMARY KEY,
    computed_at TEXT NOT NULL,
    meta TEXT NOT NULL,
    parks BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pages (
    path TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    image TEXT,
    body TEXT NOT NULL,
    computed_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS park_surroundings (
    park_code TEXT PRIMARY KEY,
    places TEXT NOT NULL,
    fetched_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS park_weather (
    park_code TEXT PRIMARY KEY,
    days TEXT NOT NULL,
    fetched_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS watch_changes_by_run ON watch_changes (run_id);
  CREATE INDEX IF NOT EXISTS clicks_by_time ON clicks (at);
  CREATE INDEX IF NOT EXISTS alerts_by_topic ON alerts (topic);
  -- A removed alert takes only its own deliveries along: no sweep over everyone's.
  CREATE TRIGGER IF NOT EXISTS alert_deliveries_cleanup AFTER DELETE ON alerts
  BEGIN
    DELETE FROM alert_deliveries WHERE alert_id = OLD.id;
  END;
`;

// Latest price per park and weekend, from its accommodation's running stats, plus the price at a cut-off (a few days
// ago), to see which way it went since. Which accommodation is cheapest shifts with availability, at times back and
// forth between rounds; a price only counts as moving when that same accommodation changed price.
const PRICE_SUMMARIES = `
  WITH ranked AS (
    SELECT *,
      ROW_NUMBER() OVER (PARTITION BY park_code, arrival ORDER BY scan_id DESC) AS position,
      SUM(total_cents) OVER weekend AS weekend_cents,
      SUM(observations) OVER weekend AS weekend_observations,
      MIN(first_observed_at) OVER weekend AS weekend_first_at
    FROM price_stats
    WHERE group_key = ?1 AND arrival >= ?2
    WINDOW weekend AS (PARTITION BY park_code, arrival)
  )
  SELECT
    park_code AS parkCode,
    parks.provider,
    arrival,
    departure,
    price_cents AS priceCents,
    CAST(ROUND(1.0 * weekend_cents / weekend_observations) AS INTEGER) AS typicalCents,
    highest_cents AS highestCents,
    lowest_cents AS lowestCents,
    NULLIF(accommodation_code, '') AS accommodationCode,
    booking_url AS bookingUrl,
    observations,
    observed_at AS observedAt,
    weekend_first_at AS firstObservedAt,
    -- Unchanged since before the cut-off, or else the price before the latest change: two changes since the cut-off
    -- are not told apart.
    CASE WHEN first_observed_at > ?3 THEN NULL WHEN since_at <= ?3 THEN price_cents ELSE previous_cents END
      AS referenceCents,
    CASE WHEN first_observed_at <= ?3 THEN MIN(observed_at, ?3) END AS referenceAt,
    scan_id AS scanId
  FROM ranked
  JOIN parks ON parks.code = ranked.park_code
  WHERE position = 1
`;

// Through the size's rounds, each finding its price by its primary key.
const PRICE_HISTORY = `
  SELECT scans.started_at AS observedAt, prices.price_cents AS priceCents
  FROM scans
  JOIN prices ON prices.scan_id = scans.id AND prices.park_code = ?2 AND prices.arrival = ?3
  WHERE scans.group_key = ?1
  ORDER BY scans.id
`;

// How many parks each provider offered for each weekend in its first and in its latest round; fewer over time means
// it is filling up.
const AVAILABILITY = `
  SELECT provider, arrival, first_scan_id AS scanId, first_at AS observedAt, first_count AS parkCount
  FROM weekend_availability WHERE group_key = ?1 AND arrival >= ?2
  UNION ALL
  SELECT provider, arrival, latest_scan_id, latest_at, latest_count
  FROM weekend_availability WHERE group_key = ?1 AND arrival >= ?2 AND latest_scan_id > first_scan_id
  ORDER BY scanId
`;

const WRITE_SETTING = `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`;

const UPSERT_PARK = `
  INSERT INTO parks (code, provider, name, region, city, country, url, prices_url, review_score, image_url, lat, lng, brand_code)
  VALUES (:code, :provider, :name, :region, :city, :country, :url, :pricesUrl, :reviewScore, :imageUrl, :lat, :lng, :brandCode)
  ON CONFLICT (code) DO UPDATE SET
    provider = excluded.provider, name = excluded.name, region = excluded.region, city = excluded.city,
    country = excluded.country,
    url = excluded.url, prices_url = excluded.prices_url, review_score = excluded.review_score,
    image_url = COALESCE(excluded.image_url, parks.image_url),
    lat = COALESCE(excluded.lat, parks.lat), lng = COALESCE(excluded.lng, parks.lng),
    brand_code = COALESCE(excluded.brand_code, parks.brand_code)
  WHERE (parks.provider, parks.name, parks.region, parks.city, parks.country, parks.url, parks.prices_url,
      parks.review_score, parks.image_url, parks.lat, parks.lng, parks.brand_code)
    IS NOT (excluded.provider, excluded.name, excluded.region, excluded.city, excluded.country, excluded.url,
      excluded.prices_url, excluded.review_score, COALESCE(excluded.image_url, parks.image_url),
      COALESCE(excluded.lat, parks.lat), COALESCE(excluded.lng, parks.lng), COALESCE(excluded.brand_code, parks.brand_code))
`;

const INSERT_PRICE = `
  INSERT OR REPLACE INTO prices (scan_id, park_code, arrival, departure, price_cents, accommodation_code, booking_url)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`;

// The same values as INSERT_PRICE. A round saved again (a retried request) counts once.
const UPSERT_PRICE_STATS = `
  INSERT INTO price_stats (group_key, arrival, park_code, accommodation_code, departure, price_cents, booking_url,
    scan_id, observed_at, first_cents, first_observed_at, observations, total_cents, highest_cents, lowest_cents, since_at)
  SELECT group_key, ?3, ?2, COALESCE(?6, ''), ?4, ?5, ?7, id, started_at, ?5, started_at, 1, ?5, ?5, ?5, started_at
  FROM scans WHERE id = ?1
  ON CONFLICT DO UPDATE SET
    departure = excluded.departure, booking_url = excluded.booking_url, price_cents = excluded.price_cents,
    scan_id = excluded.scan_id, observed_at = excluded.observed_at,
    observations = observations + 1, total_cents = total_cents + excluded.price_cents,
    highest_cents = MAX(highest_cents, excluded.price_cents), lowest_cents = MIN(lowest_cents, excluded.price_cents),
    since_at = CASE WHEN price_cents = excluded.price_cents THEN since_at ELSE excluded.observed_at END,
    previous_cents = CASE WHEN price_cents = excluded.price_cents THEN previous_cents ELSE price_cents END
  WHERE excluded.scan_id > price_stats.scan_id
`;

const UPSERT_AVAILABILITY = `
  INSERT INTO weekend_availability (group_key, arrival, provider, first_scan_id, first_at, first_count,
    latest_scan_id, latest_at, latest_count)
  SELECT group_key, ?2, ?3, id, started_at, ?4, id, started_at, ?4 FROM scans WHERE id = ?1
  ON CONFLICT DO UPDATE SET
    first_count = CASE WHEN first_scan_id = excluded.first_scan_id THEN excluded.first_count ELSE first_count END,
    latest_scan_id = excluded.latest_scan_id, latest_at = excluded.latest_at, latest_count = excluded.latest_count
  WHERE excluded.latest_scan_id >= weekend_availability.latest_scan_id
`;

// Both from the rounds kept before price_stats and weekend_availability existed, one party size at a time.
const FILL_PRICE_STATS = `
  WITH observed AS (
    SELECT scans.group_key, prices.arrival, prices.park_code, COALESCE(prices.accommodation_code, '') AS accommodation_code,
      prices.departure, prices.price_cents, prices.booking_url, prices.scan_id, scans.started_at AS observed_at
    FROM scans JOIN prices ON prices.scan_id = scans.id
    WHERE scans.group_key = ?
  ),
  ordered AS (
    SELECT *,
      ROW_NUMBER() OVER newest_first AS from_last,
      LAG(price_cents) OVER oldest_first AS before_cents,
      FIRST_VALUE(price_cents) OVER oldest_first AS first_cents,
      FIRST_VALUE(observed_at) OVER oldest_first AS first_observed_at,
      COUNT(*) OVER stay AS observations,
      SUM(price_cents) OVER stay AS total_cents,
      MAX(price_cents) OVER stay AS highest_cents,
      MIN(price_cents) OVER stay AS lowest_cents
    FROM observed
    WINDOW stay AS (PARTITION BY arrival, park_code, accommodation_code),
      oldest_first AS (stay ORDER BY scan_id),
      newest_first AS (stay ORDER BY scan_id DESC)
  ),
  -- Where each price began; the latest start is since when the current price holds.
  changes AS (
    SELECT arrival, park_code, accommodation_code, observed_at AS since_at, before_cents AS previous_cents,
      ROW_NUMBER() OVER (PARTITION BY arrival, park_code, accommodation_code ORDER BY scan_id DESC) AS from_last
    FROM ordered WHERE before_cents IS NOT price_cents
  )
  INSERT OR IGNORE INTO price_stats (group_key, arrival, park_code, accommodation_code, departure, price_cents,
    booking_url, scan_id, observed_at, first_cents, first_observed_at, observations, total_cents, highest_cents,
    lowest_cents, since_at, previous_cents)
  SELECT group_key, arrival, park_code, accommodation_code, departure, price_cents, booking_url, scan_id, observed_at,
    first_cents, first_observed_at, observations, total_cents, highest_cents, lowest_cents, since_at, previous_cents
  FROM ordered JOIN changes USING (arrival, park_code, accommodation_code)
  WHERE ordered.from_last = 1 AND changes.from_last = 1
`;

const FILL_AVAILABILITY = `
  WITH counted AS (
    SELECT scans.group_key, prices.arrival, parks.provider, prices.scan_id, scans.started_at, COUNT(*) AS park_count,
      ROW_NUMBER() OVER (PARTITION BY prices.arrival, parks.provider ORDER BY prices.scan_id) AS from_first,
      ROW_NUMBER() OVER (PARTITION BY prices.arrival, parks.provider ORDER BY prices.scan_id DESC) AS from_last
    FROM scans
    JOIN prices ON prices.scan_id = scans.id
    JOIN parks ON parks.code = prices.park_code
    WHERE scans.group_key = ?
    GROUP BY prices.arrival, parks.provider, prices.scan_id
  )
  INSERT OR IGNORE INTO weekend_availability (group_key, arrival, provider, first_scan_id, first_at, first_count,
    latest_scan_id, latest_at, latest_count)
  SELECT earliest.group_key, arrival, provider, earliest.scan_id, earliest.started_at, earliest.park_count,
    latest.scan_id, latest.started_at, latest.park_count
  FROM counted AS earliest JOIN counted AS latest USING (arrival, provider)
  WHERE earliest.from_first = 1 AND latest.from_last = 1
`;

// The party sizes that rounds collect ahead of time. Parties chosen before there were fixed sizes stay in the
// table (price alerts and history refer to them) but are no longer collected.
const FOLLOWED_PARTIES = `
  SELECT group_key AS key, party, standard,
    (SELECT started_at FROM scans WHERE scans.group_key = parties.group_key ORDER BY id DESC LIMIT 1) AS lastStartedAt,
    (SELECT started_at FROM scans
      WHERE scans.group_key = parties.group_key AND scans.finished_at IS NOT NULL AND scans.error IS NULL
      ORDER BY id DESC LIMIT 1) AS lastSucceededAt,
    EXISTS (SELECT 1 FROM scans WHERE scans.group_key = parties.group_key AND scans.finished_at IS NOT NULL) AS collected
  FROM parties
  WHERE standard = 1
  ORDER BY group_key
`;

const ALERT_COLUMNS = `
  alerts.id, alerts.topic, alerts.party_key AS partyKey, parties.party, alerts.search, alerts.query, alerts.label,
  alerts.primed, alerts.created_at AS createdAt
`;

const alertOf = (row) => ({
  ...row,
  party: row.party ? JSON.parse(row.party) : null,
  search: JSON.parse(row.search),
  primed: Boolean(row.primed),
});

const deliveryStatements = (alertId, deals, toldAt) =>
  insertRows(
    'INSERT OR REPLACE',
    'alert_deliveries',
    ['alert_id', 'park_code', 'arrival', 'price_cents', 'told_at'],
    deals.map((deal) => [alertId, deal.parkCode, deal.arrival, deal.priceCents, toldAt]),
  );

// Accommodations of a provider whose prices in a round point at one, but whose details are not known yet.
const MISSING_ACCOMMODATIONS = `
  SELECT prices.park_code AS parkCode, prices.accommodation_code AS code, prices.arrival, prices.departure
  FROM prices
  JOIN parks ON parks.code = prices.park_code
  LEFT JOIN accommodations
    ON accommodations.park_code = prices.park_code AND accommodations.code = prices.accommodation_code
  WHERE prices.scan_id = ? AND parks.provider = ? AND prices.accommodation_code IS NOT NULL
    AND accommodations.code IS NULL
  ORDER BY prices.park_code, prices.arrival
`;

const ACCOMMODATION_COLUMNS = ['park_code', 'code', 'name', 'url', 'facts', 'photos', 'fetched_at'];

const accommodationRow = (parkCode, accommodation, fetchedAt) => [
  parkCode,
  accommodation.code,
  accommodation.name ?? null,
  accommodation.url ?? null,
  JSON.stringify(accommodation.facts ?? []),
  JSON.stringify(accommodation.photos ?? []),
  fetchedAt,
];

// Multi-row inserts keep a few thousand rows to a handful of statements, which matters over the network.
const ROWS_PER_INSERT = 100;

export function insertRows(verb, table, columns, rows) {
  const statements = [];
  const placeholders = `(${columns.map(() => '?').join(', ')})`;
  for (let start = 0; start < rows.length; start += ROWS_PER_INSERT) {
    const chunk = rows.slice(start, start + ROWS_PER_INSERT);
    statements.push({
      sql: `${verb} INTO ${table} (${columns.join(', ')}) VALUES ${chunk.map(() => placeholders).join(', ')}`,
      args: chunk.flat(),
    });
  }
  return statements;
}

async function columnNames(client, table) {
  const { rows } = await client.execute(`PRAGMA table_info(${table})`);
  return rows.map((column) => column.name);
}

export async function upgradePageIndex(client) {
  const fields = ['last_indexed_at', 'index_lost_at'];
  const existing = await columnNames(client, 'page_index');
  const missing = fields.filter((field) => existing.includes(field) === false);
  if (missing.length === 0) {
    return;
  }
  try {
    await client.batch([
      ...missing.map((field) => `ALTER TABLE page_index ADD COLUMN ${field} TEXT`),
      "UPDATE page_index SET last_indexed_at = checked_at WHERE verdict = 'PASS' AND last_indexed_at IS NULL",
    ], 'write');
  } catch (error) {
    const current = await columnNames(client, 'page_index');
    if (fields.every((field) => current.includes(field)) === false) {
      throw error;
    }
  }
}

/**
 * The first schema only knew park facilities, and its park_facilities referenced them, which blocks replacing the
 * definitions each round. The definitions are fetched again anyway; the costly park mapping is kept.
 */
async function upgradeFacilities(client) {
  const columns = await columnNames(client, 'facilities');
  if (!columns.length || columns.includes('kind')) return;

  await client.executeMultiple(`
    PRAGMA foreign_keys = OFF;
    DROP TABLE facilities;
    CREATE TABLE park_facilities_unlinked (
      park_code TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      PRIMARY KEY (park_code, facility_id)
    );
    INSERT INTO park_facilities_unlinked SELECT park_code, facility_id FROM park_facilities;
    DROP TABLE park_facilities;
    ALTER TABLE park_facilities_unlinked RENAME TO park_facilities;
    PRAGMA foreign_keys = ON;
  `);
}

// Coordinates, providers, brand codes and direct booking links came later; the next price round fills them in,
// and every older park is Landal.
async function addLaterColumns(client) {
  const columns = await columnNames(client, 'parks');
  const priceColumns = await columnNames(client, 'prices');
  const scanChangeColumns = await columnNames(client, 'scan_changes');
  const clickColumns = await columnNames(client, 'clicks');
  const changes = [];
  if (!columns.includes('lat')) changes.push('ALTER TABLE parks ADD COLUMN lat REAL', 'ALTER TABLE parks ADD COLUMN lng REAL');
  if (!columns.includes('provider')) changes.push(`ALTER TABLE parks ADD COLUMN provider TEXT NOT NULL DEFAULT 'landal'`);
  if (!columns.includes('brand_code')) changes.push('ALTER TABLE parks ADD COLUMN brand_code TEXT');
  if (!priceColumns.includes('booking_url')) changes.push('ALTER TABLE prices ADD COLUMN booking_url TEXT');
  if (!scanChangeColumns.includes('stats')) changes.push('ALTER TABLE scan_changes ADD COLUMN stats TEXT');
  if (clickColumns.includes('tracking') === false) {
    changes.push('ALTER TABLE clicks ADD COLUMN tracking TEXT');
  }
  if (!clickColumns.includes('visitor')) changes.push('ALTER TABLE clicks ADD COLUMN visitor TEXT');
  if (changes.length) await client.batch(changes, 'write');
}

/** The party sizes rounds collect; a size added later is collected by the next round. */
async function seedParties(client) {
  const now = new Date().toISOString();
  const rows = [...STANDARD_PARTIES, ...FEATURE_PARTIES].map((party) => [groupKey(party), JSON.stringify(party), 1, now]);
  await client.batch(insertRows('INSERT OR IGNORE', 'parties', ['group_key', 'party', 'standard', 'used_at'], rows), 'write');
}

/**
 * price_stats and weekend_availability came later: they are filled once from the rounds kept before them, by the job
 * that claims it first. Tried once only: a failure would otherwise read every price again ten minutes later, and the
 * rounds after it count in any case.
 */
async function fillPriceStats(client) {
  const claim = await client.execute({
    sql: `INSERT INTO settings (key, value) VALUES ('priceStatsFilledAt', ?) ON CONFLICT DO NOTHING`,
    args: [new Date().toISOString()],
  });
  if (!claim.rowsAffected) return;
  for (const { key } of (await client.execute('SELECT DISTINCT group_key AS key FROM scans')).rows) {
    try {
      await client.batch([{ sql: FILL_PRICE_STATS, args: [key] }, { sql: FILL_AVAILABILITY, args: [key] }], 'write');
    } catch (error) {
      console.warn(`price stats of ${key} not filled: ${error.message}`);
    }
  }
}

/** Creates missing tables and columns; only the Mac does this, the cloud app expects them to be there. */
export async function migrate(client) {
  if (client.protocol === 'file') {
    // The app and the background job can write at the same time; the second one waits instead of failing.
    await client.execute('PRAGMA journal_mode = WAL');
    await client.execute('PRAGMA busy_timeout = 10000');
  }
  await upgradeFacilities(client);
  await client.executeMultiple(SCHEMA);
  await upgradePageIndex(client);
  await addLaterColumns(client);
  await seedParties(client);
  await fillPriceStats(client);
}

const parkRow = (park) => ({
  code: park.code,
  provider: park.provider ?? 'landal',
  name: park.name,
  region: park.region ?? null,
  city: park.city ?? null,
  country: park.country ?? null,
  url: park.url ?? null,
  pricesUrl: park.pricesUrl ?? null,
  reviewScore: park.reviewScore ?? null,
  imageUrl: park.imageUrl ?? null,
  lat: park.lat ?? null,
  lng: park.lng ?? null,
  brandCode: park.brandCode ?? null,
});

const plain = ({ rows }) => rows.map((row) => ({ ...row }));
const parseJson = (value, fallback) => (value ? JSON.parse(value) : fallback);

/** @param client a libSQL client: a local database file on the Mac, or Turso from the Mac and the cloud. */
export async function openDatabase(client, { runMigrations = true } = {}) {
  if (runMigrations) await migrate(client);

  const all = async (sql, ...args) => plain(await client.execute({ sql, args }));
  const first = async (sql, ...args) => (await all(sql, ...args))[0] ?? null;
  const readSetting = async (key) => (await first(`SELECT value FROM settings WHERE key = ?`, key))?.value ?? null;
  const settingStatement = (key, value) => ({ sql: WRITE_SETTING, args: [key, value] });
  const writeSetting = (key, value) => client.execute(settingStatement(key, value));

  return {
    async getSettings() {
      return clampSettings(parseJson(await readSetting('settings'), DEFAULT_SETTINGS));
    },

    async saveSettings(input) {
      const settings = clampSettings({ ...(await this.getSettings()), ...input });
      await writeSetting('settings', JSON.stringify(settings));
      return settings;
    },

    facilitiesUpdatedAt() {
      return readSetting('facilitiesUpdatedAt');
    },

    /** @param filterGroups `{ park, accommodation }` groups as Landal's filters list them. */
    async replaceFacilityDefinitions(filterGroups) {
      const rows = [];
      for (const [kind, groups] of Object.entries(filterGroups)) {
        for (const group of groups) {
          for (const option of group.options) {
            rows.push([option.id, option.name, group.name, kind, group.anyOf ? 1 : 0, rows.length]);
          }
        }
      }
      await client.batch(
        [
          'DELETE FROM facilities',
          ...insertRows('INSERT', 'facilities', ['id', 'name', 'group_name', 'kind', 'any_of', 'position'], rows),
        ],
        'write',
      );
    },

    /** @param parksByFacility Map of park facility id to the set of park codes that have it. */
    async replaceParkFacilities(parksByFacility) {
      const rows = [...parksByFacility].flatMap(([facilityId, codes]) => [...codes].map((code) => [code, facilityId]));
      await client.batch(
        [
          'DELETE FROM park_facilities',
          ...insertRows('INSERT OR IGNORE', 'park_facilities', ['park_code', 'facility_id'], rows),
          settingStatement('facilitiesUpdatedAt', new Date().toISOString()),
        ],
        'write',
      );
    },

    /** @param rating a matched Google place, or null when Google has no place at the park */
    async saveGoogleRating(parkCode, rating, fetchedAt = new Date().toISOString()) {
      await client.execute({
        sql: `
          INSERT INTO google_ratings (park_code, place_id, place_name, rating, rating_count, maps_url, fetched_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (park_code) DO UPDATE SET
            place_id = excluded.place_id, place_name = excluded.place_name, rating = excluded.rating,
            rating_count = excluded.rating_count, maps_url = excluded.maps_url, fetched_at = excluded.fetched_at
        `,
        args: [
          parkCode,
          rating?.placeId ?? null,
          rating?.placeName ?? null,
          rating?.rating ?? null,
          rating?.ratingCount ?? null,
          rating?.mapsUrl ?? null,
          fetchedAt,
        ],
      });
    },

    async googleRatings() {
      const rows = await all(`
        SELECT park_code AS parkCode, place_name AS placeName, rating, rating_count AS ratingCount, maps_url AS mapsUrl
        FROM google_ratings WHERE rating IS NOT NULL
      `);
      return new Map(rows.map(({ parkCode, ...rating }) => [parkCode, rating]));
    },

    /** What there is to do around each park, see server/surroundings.mjs: park code → places. */
    async surroundings() {
      const rows = await all(`SELECT park_code AS parkCode, places FROM park_surroundings`);
      return new Map(rows.map((row) => [row.parkCode, JSON.parse(row.places)]));
    },

    async saveSurroundings(parkCode, places, fetchedAt = new Date().toISOString()) {
      await client.execute({
        sql: `INSERT INTO park_surroundings (park_code, places, fetched_at) VALUES (?, ?, ?)
          ON CONFLICT (park_code) DO UPDATE SET places = excluded.places, fetched_at = excluded.fetched_at`,
        args: [parkCode, JSON.stringify(places), fetchedAt],
      });
    },

    /** The weather forecast per park (server/weather.mjs), only those fetched since `since`: park code → days. */
    async parkWeather(since) {
      const rows = await all(`SELECT park_code AS parkCode, days FROM park_weather WHERE fetched_at >= ?`, since);
      return new Map(rows.map((row) => [row.parkCode, JSON.parse(row.days)]));
    },

    async saveParkWeather(parkCode, days, fetchedAt = new Date().toISOString()) {
      await client.execute({
        sql: `INSERT INTO park_weather (park_code, days, fetched_at) VALUES (?, ?, ?)
          ON CONFLICT (park_code) DO UPDATE SET days = excluded.days, fetched_at = excluded.fetched_at`,
        args: [parkCode, JSON.stringify(days), fetchedAt],
      });
    },

    /** The school holidays (server/holidays.mjs) and when they were fetched: { holidays, fetchedAt }. */
    async schoolHolidays() {
      return parseJson(await readSetting('schoolHolidays'), { holidays: [], fetchedAt: null });
    },

    async saveSchoolHolidays(holidays, fetchedAt = new Date().toISOString()) {
      await writeSetting('schoolHolidays', JSON.stringify({ holidays, fetchedAt }));
    },

    /** Google Search Console's figures per day, page and search (server/search-console.mjs); a day read again replaces itself. */
    async saveSearchStats(rows) {
      if (!rows.length) return;
      await client.batch(
        rows.map(({ day, path, query, clicks, impressions, position }) => ({
          sql: `INSERT OR REPLACE INTO search_stats (day, path, query, clicks, impressions, position) VALUES (?, ?, ?, ?, ?, ?)`,
          args: [day, path, query, clicks, impressions, position],
        })),
        'write',
      );
    },

    /** The search figures since a day: per day, and the searches and pages shown most. Position is weighed by how often shown. */
    async searchSummary(since) {
      const sums = `SUM(clicks) AS clicks, SUM(impressions) AS impressions, SUM(position * impressions) / MAX(SUM(impressions), 1) AS position`;
      const [days, queries, pages] = await Promise.all([
        all(`SELECT day, ${sums} FROM search_stats WHERE day >= ? GROUP BY day ORDER BY day`, since),
        all(`SELECT query, ${sums} FROM search_stats WHERE day >= ? GROUP BY query ORDER BY impressions DESC LIMIT 40`, since),
        all(`SELECT path, ${sums} FROM search_stats WHERE day >= ? GROUP BY path ORDER BY impressions DESC LIMIT 40`, since),
      ]);
      return { days, queries, pages };
    },

    async searchTotals() {
      return parseJson(await readSetting('googleSearchTotals'), null);
    },

    async saveSearchTotals(totals) {
      await client.execute({
        sql: `INSERT INTO settings (key, value) VALUES ('googleSearchTotals', ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value
              WHERE COALESCE(json_extract(settings.value, '$.checkedAt'), '') <= ?`,
        args: [JSON.stringify(totals), totals.checkedAt],
      });
    },

    async seoImpressionWeeks() {
      return parseJson(await readSetting('seoImpressionWeeks'), null);
    },

    async saveSeoImpressionWeeks(weeks) {
      await client.execute({
        sql: `INSERT INTO settings (key, value) VALUES ('seoImpressionWeeks', ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value
              WHERE json_extract(settings.value, '$.end') <= ?
                AND json_extract(settings.value, '$.checkedAt') <= ?`,
        args: [JSON.stringify(weeks), weeks.end, weeks.checkedAt],
      });
    },

    async seoSearchRecovery() {
      return parseJson(await readSetting('seoSearchRecovery'), null);
    },

    async saveSeoSearchRecovery(state) {
      await client.execute({
        sql: `INSERT INTO settings (key, value) VALUES ('seoSearchRecovery', ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value
              WHERE json_extract(settings.value, '$.recent.end') <= ?
                AND json_extract(settings.value, '$.checkedAt') <= ?`,
        args: [JSON.stringify(state), state.recent.end, state.checkedAt],
      });
    },

    async seoCrawlDays(days) {
      const rows = await all(
        'SELECT value FROM settings WHERE key IN (SELECT ? || value FROM json_each(?))',
        SEO_CRAWL_DAY_PREFIX, JSON.stringify(days),
      );
      return Object.fromEntries(rows.map(({ value }) => {
        const day = JSON.parse(value);
        return [day.day, day];
      }));
    },

    async saveSeoCrawlDay(day) {
      await client.execute({
        sql: 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING',
        args: [`${SEO_CRAWL_DAY_PREFIX}${day.day}`, JSON.stringify(day)],
      });
    },

    /** Priority pages first, then the pages Google was asked about longest ago. */
    async pagesToInspect(limit, priorityPaths = []) {
      const rows = await all(
        `SELECT pages.path FROM pages LEFT JOIN page_index ON page_index.path = pages.path
         ORDER BY pages.path IN (SELECT value FROM json_each(?)) DESC,
                  page_index.checked_at IS NOT NULL, page_index.checked_at, pages.path LIMIT ?`,
        JSON.stringify(priorityPaths),
        limit,
      );
      return rows.map((row) => row.path);
    },

    async savePageIndex({ path, verdict, coverage, lastCrawl, checkedAt }) {
      await client.execute({
        sql: `INSERT INTO page_index (path, verdict, coverage, last_crawl, checked_at, last_indexed_at) VALUES (?, ?, ?, ?, ?, ?)
              ON CONFLICT(path) DO UPDATE SET verdict = excluded.verdict, coverage = excluded.coverage,
                last_crawl = excluded.last_crawl, checked_at = excluded.checked_at,
                last_indexed_at = COALESCE(excluded.last_indexed_at,
                  CASE WHEN page_index.verdict = 'PASS' THEN page_index.checked_at END, page_index.last_indexed_at),
                index_lost_at = CASE
                  WHEN excluded.verdict = 'PASS' THEN NULL
                  WHEN excluded.verdict IN ('FAIL', 'NEUTRAL') AND page_index.verdict = 'PASS' THEN excluded.checked_at
                  WHEN excluded.verdict IN ('FAIL', 'NEUTRAL') AND
                    page_index.last_indexed_at IS NOT NULL
                    THEN COALESCE(page_index.index_lost_at, excluded.checked_at)
                  ELSE page_index.index_lost_at END
              WHERE page_index.checked_at <= excluded.checked_at`,
        args: [path, verdict, coverage, lastCrawl, checkedAt, verdict === 'PASS' ? checkedAt : null],
      });
    },

    /** Most recent confirmed manual indexing request per path, stored as a calendar date. */
    async indexRequests() {
      const rows = await all('SELECT substr(key, ?) AS path, value FROM settings WHERE key GLOB ?', INDEX_REQUEST_PREFIX.length + 1, `${INDEX_REQUEST_PREFIX}*`);
      return Object.fromEntries(rows.map(({ path, value }) => [path, value]));
    },

    async saveIndexRequests(requests) {
      await client.batch(requests.map(({ path, requestedOn }) => ({
        sql: `INSERT INTO settings (key, value) VALUES (?, ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value
              WHERE settings.value < excluded.value`,
        args: [`${INDEX_REQUEST_PREFIX}${path}`, requestedOn],
      })), 'write');
    },

    async googlebotCrawls() {
      const rows = await all('SELECT substr(key, ?) AS path, value FROM settings WHERE key GLOB ?', GOOGLEBOT_CRAWL_PREFIX.length + 1, `${GOOGLEBOT_CRAWL_PREFIX}*`);
      return Object.fromEntries(rows.map(({ path, value }) => [path, JSON.parse(value)]));
    },

    async saveGooglebotCrawls(crawls) {
      if (crawls.length === 0) {
        return;
      }
      await client.batch(crawls.map(({ path, visitedAt, status }) => ({
        sql: `INSERT INTO settings (key, value) VALUES (?, ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value
              WHERE json_extract(excluded.value, '$.visitedAt') > json_extract(settings.value, '$.visitedAt')
                 OR (json_extract(excluded.value, '$.visitedAt') = json_extract(settings.value, '$.visitedAt')
                     AND json_extract(excluded.value, '$.status') > json_extract(settings.value, '$.status'))`,
        args: [`${GOOGLEBOT_CRAWL_PREFIX}${path}`, JSON.stringify({ visitedAt, status })],
      })), 'write');
    },

    /** Whether Google has each page that exists now, as last asked. */
    pageIndex() {
      return all(
        `SELECT page_index.path, verdict, coverage, last_crawl AS lastCrawl, checked_at AS checkedAt,
                last_indexed_at AS lastIndexedAt, index_lost_at AS indexLostAt
         FROM page_index JOIN pages ON pages.path = page_index.path ORDER BY page_index.path`,
      );
    },

    async searchSitemaps() {
      return parseJson(await readSetting('searchSitemaps'), null);
    },

    async saveSearchSitemaps(state) {
      await writeSetting('searchSitemaps', JSON.stringify(state));
    },

    /** The last PageSpeed check (server/pagespeed.mjs): { checkedAt, pages, history }, or null before the first. */
    async pageSpeed() {
      return parseJson(await readSetting('pageSpeed'), null);
    },

    async savePageSpeed(state) {
      await writeSetting('pageSpeed', JSON.stringify(state));
    },

    /** Bing Webmaster's figures as last read (server/bing.mjs), or null before the first. */
    async bing() {
      return parseJson(await readSetting('bing'), null);
    },

    async saveBing(state) {
      await writeSetting('bing', JSON.stringify(state));
    },

    /** The page paths already announced through IndexNow (server/indexnow.mjs). */
    async announcedPages() {
      return parseJson(await readSetting('indexNow'), []);
    },

    async saveAnnouncedPages(paths) {
      await writeSetting('indexNow', JSON.stringify(paths));
    },

    /** TradeTracker's bookings and report as last read (server/tradetracker.mjs), or null before the first. */
    async affiliateSales() {
      return parseJson(await readSetting('affiliateSales'), null);
    },

    async saveAffiliateSales(state) {
      await writeSetting('affiliateSales', JSON.stringify(state));
    },

    /** The last check of the public pages (server/seo.mjs), or null before the first. */
    async seoAudit() {
      return parseJson(await readSetting('seoAudit'), null);
    },

    async saveSeoAudit(audit) {
      await writeSetting('seoAudit', JSON.stringify(audit));
    },

    /** The holiday stays' prices of the last round (see fetchHolidayStays): [{ slug, arrival, departure, offers }]. */
    async holidayStays() {
      return parseJson(await readSetting('holidayStays'), []);
    },

    async saveHolidayStays(stays) {
      await writeSetting('holidayStays', JSON.stringify(stays));
    },

    /** Parks with coordinates whose surroundings are missing or were fetched before `fetchedBefore`, oldest first. */
    parksNeedingSurroundings(fetchedBefore) {
      return all(
        `
        SELECT parks.code, parks.lat, parks.lng
        FROM parks LEFT JOIN park_surroundings ON park_surroundings.park_code = parks.code
        WHERE parks.lat IS NOT NULL AND (park_surroundings.fetched_at IS NULL OR park_surroundings.fetched_at < ?)
        ORDER BY park_surroundings.fetched_at IS NOT NULL, park_surroundings.fetched_at
      `,
        fetchedBefore,
      );
    },

    /** Parks with coordinates whose rating is missing or was fetched before `fetchedBefore`, oldest first. */
    parksNeedingRatings(fetchedBefore) {
      return all(
        `
        SELECT parks.code, parks.provider, parks.name, parks.city, parks.lat, parks.lng
        FROM parks LEFT JOIN google_ratings ON google_ratings.park_code = parks.code
        WHERE parks.lat IS NOT NULL AND (google_ratings.fetched_at IS NULL OR google_ratings.fetched_at < ?)
        ORDER BY google_ratings.fetched_at IS NOT NULL, google_ratings.fetched_at
      `,
        fetchedBefore,
      );
    },

    /** @param month "YYYY-MM" */
    /** @param counter which monthly Google budget: the rating lookups, or the review lookups */
    async countGoogleRequest(month, counter = 'googleRequests') {
      await writeSetting(`${counter}:${month}`, String((await this.googleRequests(month, counter)) + 1));
    },

    async googleRequests(month, counter = 'googleRequests') {
      return Number((await readSetting(`${counter}:${month}`)) ?? 0);
    },

    /**
     * Adds `amount` to the counter under `key` unless that would pass `limit`; false, and nothing added, otherwise.
     * One statement, so requests at the same time cannot all slip under the limit.
     */
    async takeBudget(key, amount, limit) {
      const { rowsAffected } = await client.execute({
        sql: `INSERT INTO settings (key, value) SELECT ?1, ?2 WHERE ?2 <= ?3
              ON CONFLICT (key) DO UPDATE SET value = CAST(settings.value AS INTEGER) + ?2
              WHERE CAST(settings.value AS INTEGER) + ?2 <= ?3`,
        args: [key, amount, limit],
      });
      return rowsAffected > 0;
    },

    async googlePlaceId(code) {
      return (await first(`SELECT place_id AS placeId FROM google_ratings WHERE park_code = ?`, code))?.placeId ?? null;
    },

    async googleError() {
      return (await readSetting('googleError')) || null;
    },

    async setGoogleError(message) {
      await writeSetting('googleError', message ?? '');
    },

    /** @returns provider id → error message of the last round, for providers that failed */
    /** Per provider that failed in the last round: { error, failed, total } (counts unknown for older rounds). */
    async providerErrors() {
      const errors = parseJson(await readSetting('providerErrors'), {});
      return Object.fromEntries(
        Object.entries(errors).map(([id, value]) => [id, typeof value === 'string' ? { error: value, failed: null, total: null } : value]),
      );
    },

    async setProviderErrors(errors) {
      await writeSetting('providerErrors', JSON.stringify(errors));
    },

    /** @param kind "park" or "accommodation" */
    async facilityGroups(kind) {
      const rows = await all(
        `SELECT id, name, group_name AS groupName, any_of AS anyOf FROM facilities WHERE kind = ? ORDER BY position`,
        kind,
      );
      const groups = new Map();
      for (const { id, name, groupName, anyOf } of rows) {
        if (!groups.has(groupName)) groups.set(groupName, { name: groupName, anyOf: Boolean(anyOf), options: [] });
        groups.get(groupName).options.push({ id, name });
      }
      return [...groups.values()];
    },

    facilityNamesUpdatedAt() {
      return readSetting('facilityNamesUpdatedAt');
    },

    /**
     * Facilities as other providers' park pages name them, e.g. "Verwarmd buitenzwembad".
     * @param namesByPark Map of park code to its names; parks not in it keep theirs
     */
    async replaceFacilityNames(namesByPark) {
      const rows = [...namesByPark].flatMap(([parkCode, names]) => [...new Set(names)].map((name) => [parkCode, name]));
      await client.batch(
        [
          ...[...namesByPark.keys()].map((parkCode) => ({
            sql: `DELETE FROM park_facility_names WHERE park_code = ?`,
            args: [parkCode],
          })),
          ...insertRows('INSERT OR IGNORE', 'park_facility_names', ['park_code', 'name'], rows),
          settingStatement('facilityNamesUpdatedAt', new Date().toISOString()),
        ],
        'write',
      );
    },

    async facilityNamesByPark() {
      const byPark = new Map();
      for (const { parkCode, name } of await all(`SELECT park_code AS parkCode, name FROM park_facility_names`)) {
        if (!byPark.has(parkCode)) byPark.set(parkCode, []);
        byPark.get(parkCode).push(name);
      }
      return byPark;
    },

    async facilitiesByPark() {
      const byPark = new Map();
      for (const { parkCode, facilityId } of await all(
        `SELECT park_code AS parkCode, facility_id AS facilityId FROM park_facilities`,
      )) {
        if (!byPark.has(parkCode)) byPark.set(parkCode, []);
        byPark.get(parkCode).push(facilityId);
      }
      return byPark;
    },

    async startScan(key, startedAt = new Date().toISOString()) {
      const result = await client.execute({
        sql: `INSERT INTO scans (group_key, started_at) VALUES (?, ?)`,
        args: [key, startedAt],
      });
      return Number(result.lastInsertRowid);
    },

    async finishScan(scanId, error = null) {
      await client.execute({
        sql: `UPDATE scans SET finished_at = ?, error = ? WHERE id = ?`,
        args: [new Date().toISOString(), error, scanId],
      });
    },

    /** One round's prices, to compare with the round before it. */
    scanRows(scanId) {
      return all(
        `SELECT prices.park_code AS parkCode, parks.name AS parkName, parks.provider, prices.arrival,
          prices.price_cents AS priceCents, prices.accommodation_code AS accommodationCode, prices.booking_url AS bookingUrl
        FROM prices JOIN parks ON parks.code = prices.park_code WHERE prices.scan_id = ?`,
        scanId,
      );
    },

    /**
     * Successful rounds since `since` without a summary of their changes and price levels yet, newest first, each
     * with the successful round of the same party before it (null for a party's first round). Older rounds are
     * never summarised: the admin page does not reach back further.
     */
    scansToSummarize({ since, limit }) {
      return all(
        `SELECT scans.id AS scanId,
          (SELECT MAX(earlier.id) FROM scans AS earlier
            WHERE earlier.group_key = scans.group_key AND earlier.id < scans.id
              AND earlier.finished_at IS NOT NULL AND earlier.error IS NULL) AS previousScanId
        FROM scans LEFT JOIN scan_changes ON scan_changes.scan_id = scans.id
        WHERE scans.started_at >= ? AND scans.finished_at IS NOT NULL AND scans.error IS NULL
          AND (scan_changes.scan_id IS NULL OR scan_changes.stats IS NULL)
        -- By start, so scans_by_start stops at \`since\` instead of every round being read.
        ORDER BY scans.started_at DESC LIMIT ?`,
        since,
        limit,
      );
    },

    async saveScanChanges(scanId, previousScanId, summary, stats = null) {
      await client.execute({
        sql: `INSERT OR REPLACE INTO scan_changes (scan_id, previous_scan_id, summary, stats) VALUES (?, ?, ?, ?)`,
        args: [scanId, previousScanId, JSON.stringify(summary), stats && JSON.stringify(stats)],
      });
    },

    /** One party size's summarised rounds since `since`, oldest first: { id, startedAt, changes, stats }. */
    async roundStats(key, since) {
      const rows = await all(
        `SELECT scans.id, scans.started_at AS startedAt, scan_changes.summary, scan_changes.stats
        FROM scans JOIN scan_changes ON scan_changes.scan_id = scans.id
        WHERE scans.group_key = ? AND scans.started_at >= ? AND scan_changes.stats IS NOT NULL
        ORDER BY scans.id`,
        key,
        since,
      );
      return rows.map(({ summary, stats, ...round }) => ({ ...round, changes: JSON.parse(summary), stats: JSON.parse(stats) }));
    },

    /** How many rounds ran and prices were kept, over all party sizes, as of the last summarised rounds. */
    async adminTotals() {
      return parseJson(await readSetting('adminTotals'), { rounds: 0, prices: null, since: null });
    },

    async refreshAdminTotals() {
      const totals = await first(
        `SELECT COUNT(*) AS rounds, SUM(json_extract(scan_changes.summary, '$.prices')) AS prices,
          MIN(scans.started_at) AS since
        FROM scans LEFT JOIN scan_changes ON scan_changes.scan_id = scans.id`,
      );
      await writeSetting('adminTotals', JSON.stringify(totals));
    },

    /** Ids of the latest rounds whose accommodations were looked at. */
    async accommodationsCheckedScans() {
      return parseJson(await readSetting('accommodationsCheckedScans'), []);
    },

    async saveAccommodationsCheckedScans(scanIds) {
      await writeSetting('accommodationsCheckedScans', JSON.stringify(scanIds));
    },

    /** Where the price watch stands: its last run, a run another process started, and the prices to compare with. */
    async watchState() {
      const [last, settingRows] = await client.batch(
        [
          `SELECT MAX(at) AS lastAt FROM watch_runs`,
          `SELECT key, value FROM settings WHERE key IN ('watchClaimedAt', 'watchSnapshot')`,
        ],
        'read',
      );
      const values = Object.fromEntries(settingRows.rows.map((row) => [row.key, row.value]));
      return {
        lastAt: last.rows[0].lastAt ?? null,
        claimedAt: values.watchClaimedAt || null,
        snapshot: parseJson(values.watchSnapshot, null),
      };
    },

    async claimWatch(at) {
      await writeSetting('watchClaimedAt', at);
    },

    /** A watch run with its price changes, and its prices for the next run to compare with. */
    async saveWatchRun({ at, summary, changes, snapshot }) {
      await client.batch(
        [
          { sql: `INSERT INTO watch_runs (at, summary) VALUES (?, ?)`, args: [at, JSON.stringify(summary)] },
          ...changes.map((change) => ({
            sql: `INSERT INTO watch_changes (run_id, provider, park, accommodation, arrival, old_cents, new_cents)
              VALUES ((SELECT id FROM watch_runs WHERE at = ?), ?, ?, ?, ?, ?, ?)`,
            args: [at, change.provider, change.park, change.accommodation, change.arrival, change.oldCents, change.newCents],
          })),
          ...(snapshot ? [settingStatement('watchSnapshot', JSON.stringify(snapshot))] : []),
          settingStatement('watchClaimedAt', ''),
        ],
        'write',
      );
    },

    async watchRuns(since) {
      const rows = await all(`SELECT at, summary FROM watch_runs WHERE at >= ? ORDER BY at`, since);
      return rows.map((row) => ({ at: row.at, summary: JSON.parse(row.summary) }));
    },

    watchChanges(since) {
      return all(
        `SELECT watch_runs.at, provider, park, accommodation, arrival, old_cents AS oldCents, new_cents AS newCents
        FROM watch_changes JOIN watch_runs ON watch_runs.id = watch_changes.run_id
        WHERE watch_runs.at >= ? ORDER BY watch_runs.at`,
        since,
      );
    },

    /** A visitor going to a provider through a tracked link; `visitor` is a code that holds for one day only. */
    async saveClick({ provider, parkCode = null, arrival = null, source = null, partyKey = null, visitor = null, tracking = 'direct' }, at = new Date().toISOString()) {
      await client.execute({
        sql: `INSERT INTO clicks (at, provider, park_code, arrival, source, party_key, visitor, tracking) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [at, provider, parkCode, arrival, source, partyKey, visitor, tracking],
      });
    },

    /** The day's random salt for visitor codes; replaced the next day, so older codes cannot be traced back. */
    async clickSalt(day) {
      const current = await readSetting('clickSalt');
      if (current?.startsWith(`${day}|`)) return current;
      const { rows } = await client.execute({
        sql: `INSERT INTO settings (key, value) VALUES ('clickSalt', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value
              WHERE substr(settings.value, 1, 10) <> substr(excluded.value, 1, 10) RETURNING value`,
        args: [`${day}|${crypto.randomUUID()}`],
      });
      return rows[0]?.value ?? readSetting('clickSalt');
    },

    // Older scans identified from the full request log can look harmless in sampled Analytics Engine data.
    async previousClickScans(since) {
      const rows = await all("SELECT DISTINCT visitor FROM clicks WHERE at >= ? AND tracking = 'burst'", since);
      return new Set(rows.map(row => row.visitor));
    },

    /** Rows without tracking predate the bot filter. Only corroborated historical clicks are eligible. */
    async clickStats(since, options = {}) {
      const [verified, legacy] = await client.batch([
        {
          sql: `SELECT c.at, c.provider, c.source, c.park_code AS parkCode, p.name, c.visitor, c.tracking
                FROM clicks c LEFT JOIN parks p ON p.code = c.park_code
                WHERE c.at >= ? AND c.tracking IS NOT NULL ORDER BY c.at`,
          args: [since],
        },
        { sql: 'SELECT COUNT(*) AS n FROM clicks WHERE at >= ? AND tracking IS NULL', args: [since] },
      ], 'read');
      const rows = plain(verified);
      const evidence = await visitEvidence(rows, options.queryEvents, since);
      return clickSummary(rows, Number(legacy.rows[0].n), { ...options, evidence });
    },

    /** A visitor's remark with their answer to "did you find what you were looking for". */
    async saveFeedback({ found, comment, path }, at = new Date().toISOString()) {
      await client.execute({ sql: `INSERT INTO feedback (at, found, path, comment) VALUES (?, ?, ?, ?)`, args: [at, found, path, comment] });
    },

    /** The latest remarks, newest first, for the admin's Bezoekers page. */
    recentFeedback(limit = 50) {
      return all(`SELECT at, found, path, comment FROM feedback ORDER BY id DESC LIMIT ?`, limit);
    },

    /** Park code → name, for the codes given. */
    async parkNames(codes) {
      const unique = [...new Set(codes)].slice(0, 100);
      if (!unique.length) return {};
      const rows = await all(`SELECT code, name FROM parks WHERE code IN (${unique.map(() => '?').join(', ')})`, ...unique);
      return Object.fromEntries(rows.map((row) => [row.code, row.name]));
    },

    /**
     * Parks at least `minimum` visitors clicked through to a provider since `since`: park code → visitors, most first.
     * A visitor counts once a day, so one person clicking again and again makes nothing popular.
     */
    async popularParks(since, { minimum, limit }) {
      const rows = await all(
        `SELECT park_code AS parkCode, COUNT(DISTINCT visitor) AS clicks FROM clicks
          WHERE at >= ? AND park_code IS NOT NULL AND visitor IS NOT NULL AND (tracking IS NULL OR tracking <> 'test')
          GROUP BY park_code HAVING COUNT(DISTINCT visitor) >= ? ORDER BY clicks DESC LIMIT ?`,
        since,
        minimum,
        limit,
      );
      return new Map(rows.map((row) => [row.parkCode, Number(row.clicks)]));
    },

    async saveAdminStats(key, { computedAt, data }) {
      await client.execute({
        sql: `INSERT OR REPLACE INTO admin_stats (group_key, computed_at, data) VALUES (?, ?, ?)`,
        args: [key, computedAt, data],
      });
    },

    /** @returns the gzipped admin charts of a party size as an ArrayBuffer, or null before they were computed */
    async adminStats(key) {
      return (await first(`SELECT data FROM admin_stats WHERE group_key = ?`, key))?.data ?? null;
    },

    async adminStatsComputedAt(key) {
      return (await first(`SELECT computed_at AS computedAt FROM admin_stats WHERE group_key = ?`, key))?.computedAt ?? null;
    },

    /**
     * One park's prices per round and weekend since `since`, for a party size. Turso puts the JSON together, so the
     * cloud app passes it on without unpacking: it has little CPU time per request.
     * @returns { park, accommodations, rows } as JSON texts; rows are [startedAt, arrival, priceCents, accommodationCode]
     */
    async parkHistory(code, key, since) {
      const [park, accommodations, rows] = await client.batch(
        [
          {
            sql: `SELECT json_object('code', parks.code, 'name', parks.name, 'provider', parks.provider, 'city', parks.city,
                'region', parks.region, 'country', parks.country, 'url', parks.url, 'pricesUrl', parks.prices_url,
                'imageUrl', parks.image_url, 'rating', google_ratings.rating, 'ratingCount', google_ratings.rating_count,
                'mapsUrl', google_ratings.maps_url) AS json
              FROM parks LEFT JOIN google_ratings ON google_ratings.park_code = parks.code WHERE parks.code = ?`,
            args: [code],
          },
          {
            sql: `SELECT json_group_object(code, json_object('name', name, 'url', url, 'photo', json_extract(photos, '$[0]')))
                AS json FROM accommodations WHERE park_code = ?`,
            args: [code],
          },
          {
            sql: `SELECT json_group_array(json_array(startedAt, arrival, priceCents, accommodationCode)) AS json FROM (
                SELECT scans.started_at AS startedAt, prices.arrival, prices.price_cents AS priceCents,
                  prices.accommodation_code AS accommodationCode
                FROM scans JOIN prices ON prices.scan_id = scans.id AND prices.park_code = ?
                WHERE scans.group_key = ? AND scans.started_at >= ?
                  AND scans.finished_at IS NOT NULL AND scans.error IS NULL
                ORDER BY scans.id, prices.arrival)`,
            args: [code, key, since],
          },
        ],
        'read',
      );
      return { park: park.rows[0]?.json ?? null, accommodations: accommodations.rows[0].json, rows: rows.rows[0].json };
    },

    /**
     * Per park, how one weekend's price went for a party size, from price_stats: the first and the latest price seen,
     * the lowest and highest, and how often it was seen. Put together as JSON by Turso, like parkHistory.
     * @returns { latestAt, parks } as JSON texts; parks are [parkCode, firstCents, firstAt, lastCents, lastAt,
     *   lowCents, highCents, observations]
     */
    async weekendHistory(arrival, key) {
      const [latest, parks] = await client.batch(
        [
          {
            sql: `SELECT json_quote(MAX(started_at)) AS json FROM scans
              WHERE group_key = ? AND finished_at IS NOT NULL AND error IS NULL`,
            args: [key],
          },
          {
            sql: `WITH ranked AS (
                SELECT *, ROW_NUMBER() OVER (PARTITION BY park_code ORDER BY first_observed_at) AS fromFirst,
                  ROW_NUMBER() OVER (PARTITION BY park_code ORDER BY scan_id DESC) AS fromLast
                FROM price_stats WHERE group_key = ? AND arrival = ?
              )
              SELECT json_group_array(json_array(park, firstCents, firstAt, lastCents, lastAt, low, high, n)) AS json FROM (
                SELECT park_code AS park,
                  MAX(CASE WHEN fromFirst = 1 THEN first_cents END) AS firstCents,
                  MAX(CASE WHEN fromFirst = 1 THEN first_observed_at END) AS firstAt,
                  MAX(CASE WHEN fromLast = 1 THEN price_cents END) AS lastCents,
                  MAX(CASE WHEN fromLast = 1 THEN observed_at END) AS lastAt,
                  MIN(lowest_cents) AS low, MAX(highest_cents) AS high, SUM(observations) AS n
                FROM ranked GROUP BY park_code)`,
            args: [key, arrival],
          },
        ],
        'read',
      );
      return { latestAt: latest.rows[0].json, parks: parks.rows[0].json };
    },

    /** The latest rounds for the admin page, with what each changed when that is known. */
    async rounds(limit) {
      const rows = await all(
        `SELECT scans.id, scans.group_key AS groupKey, scans.started_at AS startedAt, scans.finished_at AS finishedAt,
          scans.error, scan_changes.previous_scan_id AS previousScanId, scan_changes.summary
        FROM scans LEFT JOIN scan_changes ON scan_changes.scan_id = scans.id
        ORDER BY scans.id DESC LIMIT ?`,
        limit,
      );
      return rows.map(({ summary, ...round }) => ({ ...round, changes: parseJson(summary, null) }));
    },

    lastScan(key) {
      return first(
        `
        SELECT started_at AS startedAt, finished_at AS finishedAt, error
        FROM scans WHERE group_key = ? AND finished_at IS NOT NULL
        ORDER BY id DESC LIMIT 1
      `,
        key,
      );
    },

    /** @returns group key → id of its last finished scan, whose prices the screen shows */
    async lastFinishedScans() {
      const rows = await all(
        `SELECT group_key AS key,
          (SELECT id FROM scans WHERE scans.group_key = parties.group_key AND finished_at IS NOT NULL ORDER BY id DESC LIMIT 1)
            AS scanId
        FROM parties`,
      );
      return new Map(rows.filter(({ scanId }) => scanId !== null).map(({ key, scanId }) => [key, Number(scanId)]));
    },

    /** Includes scans that are still running, possibly in another process. */
    async lastStartedAt(key) {
      return (await first(`SELECT started_at AS startedAt FROM scans WHERE group_key = ? ORDER BY id DESC LIMIT 1`, key))
        ?.startedAt ?? null;
    },

    /**
     * @param alert { id, topic, partyKey, search, query, label, primed }; `seen` are the deals it matched when it was
     *   set, which are no news. Without them (`primed` false) the first check takes in what matches silently.
     */
    async saveAlert(alert, seen = [], createdAt = new Date().toISOString()) {
      await client.batch(
        [
          {
            sql: `INSERT INTO alerts (id, topic, party_key, search, query, label, primed, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [alert.id, alert.topic, alert.partyKey, JSON.stringify(alert.search), alert.query, alert.label, alert.primed ? 1 : 0, createdAt],
          },
          ...deliveryStatements(alert.id, seen, createdAt),
        ],
        'write',
      );
    },

    /** @param topic only that phone's alerts; omitted, every alert */
    async alerts(topic = null) {
      const select = `SELECT ${ALERT_COLUMNS} FROM alerts LEFT JOIN parties ON parties.group_key = alerts.party_key`;
      const rows =
        topic === null
          ? await all(`${select} ORDER BY alerts.created_at`)
          : await all(`${select} WHERE alerts.topic = ? ORDER BY alerts.created_at`, topic);
      return rows.map(alertOf);
    },

    async alertCount() {
      return Number((await first(`SELECT COUNT(*) AS count FROM alerts`)).count);
    },

    /** Only with the topic it belongs to, so nobody removes another phone's alerts; a trigger removes its deliveries. */
    async deleteAlert(id, topic) {
      const removed = await client.execute({ sql: `DELETE FROM alerts WHERE id = ? AND topic = ?`, args: [id, topic] });
      return removed.rowsAffected > 0;
    },

    /** @returns park|arrival → the price in cents the last message (or the setting up) had */
    async alertDeliveries(alertId) {
      const rows = await all(
        `SELECT park_code AS parkCode, arrival, price_cents AS priceCents FROM alert_deliveries WHERE alert_id = ?`,
        alertId,
      );
      return new Map(rows.map((row) => [`${row.parkCode}|${row.arrival}`, row.priceCents]));
    },

    async recordDeliveries(alertId, deals, toldAt = new Date().toISOString()) {
      await client.batch(
        [...deliveryStatements(alertId, deals, toldAt), { sql: `UPDATE alerts SET primed = 1 WHERE id = ?`, args: [alertId] }],
        'write',
      );
    },

    /** How many scans each party size started since `since`: { groupKey: count }. */
    async scanStartsSince(since) {
      const rows = await all(`SELECT group_key AS key, COUNT(*) AS count FROM scans WHERE started_at >= ? GROUP BY group_key`, since);
      return Object.fromEntries(rows.map((row) => [row.key, Number(row.count)]));
    },

    /** @returns [{ key, party, standard, lastStartedAt, lastSucceededAt, collected }] for every party size rounds collect */
    async followedParties() {
      return (await all(FOLLOWED_PARTIES)).map((row) => ({
        key: row.key,
        party: JSON.parse(row.party),
        standard: Boolean(row.standard),
        lastStartedAt: row.lastStartedAt ?? null,
        lastSucceededAt: row.lastSucceededAt ?? null,
        collected: Boolean(row.collected),
      }));
    },

    /** Offers may carry their accommodation's details (Molecaten lists them with the prices); those are kept too. */
    async savePrices(scanId, weekend, offers) {
      if (!offers.length) return;
      const fetchedAt = new Date().toISOString();
      const accommodations = offers
        .filter((offer) => offer.accommodation?.code)
        .map((offer) => accommodationRow(offer.park.code, offer.accommodation, fetchedAt));
      const parksPerProvider = Map.groupBy(offers, (offer) => parkRow(offer.park).provider);
      await client.batch(
        [
          ...offers.flatMap((offer) => {
            const price = [
              scanId,
              offer.park.code,
              weekend.arrival,
              weekend.departure,
              offer.priceCents,
              offer.accommodationCode,
              offer.bookingUrl ?? null,
            ];
            return [
              { sql: UPSERT_PARK, args: parkRow(offer.park) },
              { sql: INSERT_PRICE, args: price },
              { sql: UPSERT_PRICE_STATS, args: price },
            ];
          }),
          ...[...parksPerProvider].map(([provider, list]) => ({
            sql: UPSERT_AVAILABILITY,
            args: [scanId, weekend.arrival, provider, new Set(list.map((offer) => offer.park.code)).size],
          })),
          ...insertRows('INSERT OR REPLACE', 'accommodations', ACCOMMODATION_COLUMNS, accommodations),
        ],
        'write',
      );
    },

    async saveAccommodations(parkCode, accommodations, fetchedAt = new Date().toISOString()) {
      if (!accommodations.length) return;
      const rows = accommodations.map((accommodation) => accommodationRow(parkCode, accommodation, fetchedAt));
      await client.batch(insertRows('INSERT OR REPLACE', 'accommodations', ACCOMMODATION_COLUMNS, rows), 'write');
    },

    /** @returns [{ parkCode, code, arrival, departure }]: each weekend of the scan that points at an unknown one */
    missingAccommodations(scanId, provider) {
      return all(MISSING_ACCOMMODATIONS, scanId, provider);
    },

    /** @returns park code → accommodation code → { name, url, facts, photos } */
    /** The pages of these accommodations, where known: [{ parkCode, code, url }]. @param pairs [[parkCode, code]] */
    accommodationPages(pairs) {
      if (!pairs.length) return [];
      return all(
        `SELECT park_code AS parkCode, code, url FROM accommodations
        WHERE url IS NOT NULL AND (park_code, code) IN (VALUES ${pairs.map(() => '(?, ?)').join(', ')})`,
        ...pairs.flat(),
      );
    },

    async accommodations() {
      const byPark = new Map();
      for (const { parkCode, code, name, url, facts, photos } of await all(
        `SELECT park_code AS parkCode, code, name, url, facts, photos FROM accommodations`,
      )) {
        if (!byPark.has(parkCode)) byPark.set(parkCode, {});
        byPark.get(parkCode)[code] = { name, url, facts: JSON.parse(facts), photos: JSON.parse(photos) };
      }
      return byPark;
    },

    /** One park, as a live quote needs it: its provider and pages. */
    park(code) {
      return first(`SELECT code, provider, name, country, url, prices_url AS pricesUrl FROM parks WHERE code = ?`, code);
    },

    async parks() {
      const rows = await all(`
        SELECT code, provider, name, region, city, country, url, prices_url AS pricesUrl,
          review_score AS reviewScore, image_url AS imageUrl, lat, lng, brand_code AS brandCode
        FROM parks
      `);
      return new Map(rows.map((park) => [park.code, park]));
    },

    /** @param referenceBefore ISO timestamp: the trend reference is the latest observation at or before it */
    priceSummaries(key, fromArrival, referenceBefore = new Date().toISOString()) {
      return all(PRICE_SUMMARIES, key, fromArrival, referenceBefore);
    },

    priceHistory(key, parkCode, arrival) {
      return all(PRICE_HISTORY, key, parkCode, arrival);
    },

    availability(key, fromArrival) {
      return all(AVAILABILITY, key, fromArrival);
    },

    /**
     * The screen's data, computed once per round so that showing it costs one read (the cloud app's database is
     * billed per row read). `meta` is JSON; `parks` is gzipped JSON, served as is.
     */
    async saveOverview(key, { computedAt, meta, parks }) {
      await client.execute({
        sql: `
          INSERT INTO overviews (group_key, computed_at, meta, parks) VALUES (?, ?, ?, ?)
          ON CONFLICT (group_key) DO UPDATE SET
            computed_at = excluded.computed_at, meta = excluded.meta, parks = excluded.parks
        `,
        args: [key, computedAt, meta, parks],
      });
    },

    async overviewComputedAt(key) {
      return (await first(`SELECT computed_at AS computedAt FROM overviews WHERE group_key = ?`, key))?.computedAt ?? null;
    },

    /** @returns the gzipped park list as an ArrayBuffer, or null before the first round with these settings */
    async overviewParks(key) {
      return (await first(`SELECT parks FROM overviews WHERE group_key = ?`, key))?.parks ?? null;
    },

    /** The public pages (server/pages.mjs), all at once: a weekend gone by loses its page. One row per statement, as a page is large. */
    async replacePages(pages, computedAt) {
      const insert = `INSERT INTO pages (path, title, description, image, body, computed_at) VALUES (?, ?, ?, ?, ?, ?)`;
      await client.batch(
        [
          'DELETE FROM pages',
          ...pages.map((page) => ({ sql: insert, args: [page.path, page.title, page.description, page.image, page.body, computedAt] })),
        ],
        'write',
      );
    },

    page(path) {
      return first(`SELECT title, description, image, body FROM pages WHERE path = ?`, path);
    },

    pagePaths() {
      return all(`SELECT path, computed_at AS computedAt FROM pages ORDER BY path`);
    },

    /** Everything the status call needs, in one round trip. */
    async statusInputs() {
      const [settingRows, overviewRows] = await client.batch(
        [
          `SELECT key, value FROM settings WHERE key IN ('settings', 'collector', 'scanRequestedAt')`,
          `SELECT group_key AS groupKey, computed_at AS computedAt, meta FROM overviews ORDER BY computed_at DESC`,
        ],
        'read',
      );
      const values = Object.fromEntries(settingRows.rows.map((row) => [row.key, row.value]));
      return {
        settings: clampSettings(parseJson(values.settings, DEFAULT_SETTINGS)),
        collector: parseJson(values.collector, null),
        scanRequestedAt: values.scanRequestedAt || null,
        overviews: plain(overviewRows),
      };
    },

    /** Progress of the price round, for other processes: the cloud app, or the app while the background job runs. */
    async saveCollectorStatus(status) {
      await writeSetting('collector', JSON.stringify(status));
    },

    async collectorStatus() {
      return parseJson(await readSetting('collector'), null);
    },

    /** The cloud app cannot fetch prices itself; it leaves this request for the Mac. */
    /**
     * Leaves a round for the Mac: of the given party sizes, or of all of them when none are given. A request still
     * waiting is kept; one for all sizes covers any other.
     */
    async requestScan({ parties = [], requestedAt = new Date().toISOString() } = {}) {
      const pending = await this.scanRequest();
      const everything = !parties.length || (pending.requestedAt !== null && !pending.parties.length);
      await writeSetting('scanRequestedParties', JSON.stringify(everything ? [] : [...new Set([...pending.parties, ...parties])]));
      await writeSetting('scanRequestedAt', requestedAt);
    },

    async scanRequestedAt() {
      return (await readSetting('scanRequestedAt')) || null;
    },

    /** The waiting request, if any: { requestedAt, parties }, where no parties means all sizes. */
    async scanRequest() {
      return {
        requestedAt: await this.scanRequestedAt(),
        parties: parseJson(await readSetting('scanRequestedParties'), []),
      };
    },

    async clearScanRequest() {
      await writeSetting('scanRequestedAt', '');
      await writeSetting('scanRequestedParties', '');
    },

    close() {
      client.close();
    },
  };
}
