<script setup>
import { computed, ref, watch } from 'vue';
import { formatShortDate, formatTimestamp } from '../../lib/format.js';
import { providerName } from '../../lib/providers.js';
import ChartCard from '../components/ChartCard.vue';
import EChart from '../components/EChart.vue';
import StatTile from '../components/StatTile.vue';
import { columns, countLabel } from '../lib/chart-options.js';
import { usePalette } from '../lib/palette.js';
import { count } from '../useRounds.js';
import { checkedTime, providerComparison, testRegistration } from '../lib/click-comparison.js';
import { shiftDays } from '../../../shared/weekends.mjs';

// The clicks through to providers: what earns the site its fees. Counted by /api/go.
const PERIODS = [7, 30, 90];
// Where on the page a click came from, as trackedBookingUrl names it.
const SOURCES = { kaartje: 'Knop op een kaartje', parkvenster: 'Knop in het parkvenster' };

// TradeTracker's own words for where a booking stands.
const STATUSES = { pending: 'In afwachting', accepted: 'Goedgekeurd', rejected: 'Afgekeurd' };
const money = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });

const palette = usePalette();
const days = ref(30);
const stats = ref(null);
// loading, failed or ready
const state = ref('loading');

let requestNumber = 0;
async function load() {
  const current = ++requestNumber;
  state.value = 'loading';
  try {
    const response = await fetch(`/api/admin/clicks?days=${days.value}`, { cache: 'no-store' });
    if (response.ok === false) {
      throw new Error(`Clicks failed with ${response.status}`);
    }
    const result = await response.json();
    if (current === requestNumber) {
      stats.value = result;
      state.value = 'ready';
    }
  } catch {
    if (current === requestNumber) {
      state.value = 'failed';
    }
  }
}
watch(days, load, { immediate: true });

const comparison = computed(() => (stats.value?.comparison ?? []).map(providerComparison));
const testRows = computed(() => (stats.value?.tests ?? []).map(testRegistration));
const filtered = computed(() => count(stats.value.filtering.behavior));
const filterLimited = computed(() => stats.value.filtering.activityAvailable === false);
const checked = computed(() => sales.value?.checkedAt ? 'TradeTracker gecontroleerd op ' + checkedTime(sales.value.checkedAt) : 'TradeTracker nog niet gecontroleerd');
const period = computed(() => `${formatShortDate(stats.value.from)} t/m ${formatShortDate(stats.value.to)}`);
const perDay = computed(() => {
  const byDay = new Map((stats.value?.days ?? []).map((row) => [row.day, row.clicks]));
  return Array.from({ length: days.value }, (_, index) => {
    const day = shiftDays(stats.value.from, index);
    return { day, clicks: byDay.get(day) ?? 0 };
  });
});
const periodTotal = computed(() => stats.value.total.clicks);

const tiles = computed(() => {
  const total = stats.value.total;
  const affiliate = stats.value.comparison.reduce((sum, row) => sum + row.affiliate, 0);
  return [
    { label: 'Klikken na filtering', value: count(total.clicks), trend: perDay.value.map(row => row.clicks), hint: period.value },
    { label: 'Unieke bezoekers', value: count(total.visitors), hint: 'Per dag geteld en opgeteld' },
    { label: 'Via affiliate-links', value: count(affiliate), hint: 'Vanaf de start per campagne' },
    { label: 'Vandaag', value: count(perDay.value.at(-1).clicks), hint: 'Na filtering' },
  ];
});

const dayChart = computed(() => ({
  option: columns(palette.value, {
    labels: perDay.value.map((row) => formatShortDate(row.day)),
    values: perDay.value.map((row) => row.clicks),
    name: 'klikken',
    valueFormatter: countLabel,
  }),
  table: { columns: [{ label: 'Dag' }, { label: 'Klikken', align: 'right' }], rows: perDay.value.map((row) => [formatShortDate(row.day), count(row.clicks)]) },
}));

const splitChart = (rows, label, name) => ({
  option: columns(palette.value, { labels: rows.map(label), values: rows.map((row) => row.clicks), name: 'klikken', valueFormatter: countLabel }),
  table: { columns: [{ label: name }, { label: 'Klikken', align: 'right' }], rows: rows.map((row) => [label(row), count(row.clicks)]) },
});
const providerChart = computed(() => splitChart(stats.value?.providers ?? [], (row) => providerName(row.provider), 'Aanbieder'));
const sourceChart = computed(() => splitChart(stats.value?.sources ?? [], (row) => SOURCES[row.source] ?? row.source ?? 'Onbekend', 'Plek'));
const parks = computed(() =>
  (stats.value?.parks ?? []).map((row) => ({ ...row, to: `/beheer/parken/${encodeURIComponent(row.parkCode)}`, provider: providerName(row.provider) })),
);

// What TradeTracker registered: the clicks that became a booking, and what they pay.
const sales = computed(() => stats.value?.sales ?? null);
const bookings = computed(() =>
  (sales.value?.transactions ?? []).map((entry) => ({
    ...entry,
    when: formatTimestamp(entry.registeredAt),
    status: STATUSES[entry.status] ?? entry.status,
    rejected: entry.status === 'rejected',
    to: entry.parkCode ? `/beheer/parken/${encodeURIComponent(entry.parkCode)}` : null,
    place: entry.source ? (SOURCES[entry.source] ?? entry.source) : entry.parkCode ? '' : entry.reference,
    order: entry.orderAmount == null ? '–' : money.format(entry.orderAmount),
    fee: money.format(entry.commission),
  })),
);
const salesTiles = computed(() => {
  const kept = (sales.value?.transactions ?? []).filter((entry) => entry.status !== 'rejected');
  const sum = (status) => kept.filter((entry) => entry.status === status).reduce((total, entry) => total + entry.commission, 0);
  return [
    { label: 'Boekingen', value: count(kept.length), hint: 'laatste 180 dagen, zonder afgekeurde' },
    { label: 'Commissie goedgekeurd', value: money.format(sum('accepted')) },
    { label: 'Commissie in afwachting', value: money.format(sum('pending')), hint: 'de aanbieder keurt na het verblijf' },
  ];
});
</script>

<template>
  <p v-if="state === 'loading'" class="text-ink-secondary" role="status">Laden…</p>
  <p v-else-if="state === 'failed'" class="rounded-2xl bg-warning-wash px-4 py-3 text-sm text-warning-ink" role="status">
    De klikken konden niet worden geladen.
    <button class="font-medium underline" type="button" @click="load">Opnieuw proberen</button>
  </p>
  <div v-else class="flex flex-col gap-6">
    <div class="flex flex-wrap items-center gap-3">
      <p class="max-w-3xl flex-1 text-ink-secondary">
        Vermoedelijk menselijke klikken naar aanbieders. Bekende bots, beheerbezoeken, voorvertoningen en testklikken zijn uitgesloten.
      </p>
      <label class="flex items-center gap-2 text-sm">
        <span class="text-ink-secondary">Periode</span>
        <select v-model.number="days" class="h-9 rounded-xl bg-surface px-3 font-medium ring-1 ring-field">
          <option v-for="period in PERIODS" :key="period" :value="period">Laatste {{ period }} dagen</option>
        </select>
      </label>
    </div>

    <section aria-label="Kerncijfers" class="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <StatTile v-for="tile in tiles" :key="tile.label" v-bind="tile" />
    </section>

    <section aria-labelledby="comparison-title">
      <div class="mb-3 flex flex-wrap items-baseline justify-between gap-1">
        <h2 id="comparison-title" class="text-lg font-semibold">Affiliateklikken per aanbieder</h2>
        <p class="text-sm text-ink-secondary">{{ checked }}</p>
      </div>
      <div class="grid gap-3 xl:grid-cols-3">
        <article
          v-for="row in comparison"
          :key="row.id"
          class="min-w-0 rounded-2xl bg-surface p-4 ring-1 ring-line"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="font-semibold">{{ row.name }}</h3>
            <span :class="row.tone" class="rounded-full px-2.5 py-1 text-xs font-semibold">{{ row.label }}</span>
          </div>
          <p class="mt-1 text-xs text-ink-secondary">Actief sinds {{ row.since }}</p>
          <table class="mt-3 w-full text-right text-sm tabular-nums">
            <caption class="sr-only">Affiliateklikken voor {{ row.name }}</caption>
            <thead class="text-ink-secondary">
              <tr>
                <th scope="col" class="py-2 text-left font-medium">Bron</th>
                <th scope="col" class="font-medium">Klikken</th>
                <th scope="col" class="font-medium">Uniek</th>
              </tr>
            </thead>
            <tbody>
              <tr class="border-t border-line">
                <th scope="row" class="py-2 text-left font-medium">Parkjeweg</th>
                <td class="font-semibold">{{ row.local }}</td>
                <td>{{ row.visitors }}</td>
              </tr>
              <tr class="border-y border-line">
                <th scope="row" class="py-2 text-left font-medium">TradeTracker</th>
                <td class="font-semibold">{{ row.remote }}</td>
                <td>{{ row.unique }}</td>
              </tr>
            </tbody>
          </table>
          <p class="mt-3 text-sm">{{ row.explanation }}</p>
          <p v-if="row.excluded" class="mt-1 text-xs text-ink-secondary">{{ row.excluded }}</p>
        </article>
      </div>
      <p class="mt-3 text-sm text-ink-secondary">
        {{ count(stats.total.suspicious) }} verdachte klikken uitgefilterd, waarvan {{ filtered }} op basis van bezoekgedrag.
      </p>
      <p v-if="filterLimited" class="mt-2 text-sm text-warning-ink" role="status">
        Bezoekgegevens van Cloudflare zijn tijdelijk niet beschikbaar. Het filter gebruikt alleen de klikpatronen.
      </p>
      <details class="mt-3 rounded-xl bg-surface px-4 py-3 text-sm ring-1 ring-line">
        <summary class="cursor-pointer font-medium">Hoe worden klikken gefilterd en vergeleken?</summary>
        <div class="mt-3 grid gap-2 text-ink-secondary">
          <p>Parkjeweg telt elke anonieme bezoekerscode één keer per dag. De code wisselt om middernacht UTC. TradeTracker bepaalt zelf welke klikken uniek zijn.</p>
          <p>Bij 6 klikken binnen 10 seconden of 12 binnen een minuut sluiten we alle klikken van die dagcode uit, ook bij andere aanbieders.</p>
          <p>We controleren ook of iemand binnen een minuut vanuit hetzelfde blok 6 verschillende parken van minstens 2 aanbieders opent, of rond een klik 30 verschillende pagina’s per minuut bekijkt. Geregistreerde acties zoals filteren of sorteren voorkomen uitsluiting op deze twee gronden.</p>
          <p>Van de oudere verzoeken konden we er {{ count(stats.total.unverified) }} niet bevestigen via Cloudflare. Ze blijven buiten de cijfers. De telling is een schatting.</p>
          <p>De grafieken bevatten ook directe klikken. De vergelijking begint per campagne op de activeringsdatum. Parkjeweg telt vanaf het exacte tijdstip, TradeTracker rapporteert per kalenderdag. De tijden zijn Nederlands.</p>
          <p>Na elke prijsronde halen we TradeTracker op. Bij minstens één affiliateklik van 24 uur of ouder en nul gemelde klikken verschijnt een waarschuwing. Een streepje betekent dat een getal ontbreekt of dat we bij een combinatie van tests en gewone klikken het unieke aantal niet betrouwbaar kunnen bepalen.</p>
        </div>
      </details>
    </section>

    <section aria-labelledby="test-clicks-title" class="min-w-0 rounded-2xl bg-surface p-4 ring-1 ring-line sm:p-5">
      <h2 id="test-clicks-title" class="text-lg font-semibold">Testklikken</h2>
      <p class="mt-1 text-sm text-ink-secondary">
        Tests met <code>test-pjw</code> en oude proefklikken blijven buiten de vergelijking en grafieken.
        Eén test kan bij meerdere bronnen staan. Een gelijktijdige klik zonder park en bron van dezelfde bezoeker staat apart als vermoedelijke test.
      </p>
      <p v-if="testRows.length === 0" class="mt-3 text-sm">Geen testklikken gevonden in deze periode.</p>
      <ul v-else class="mt-3 divide-y divide-line border-t border-line">
        <li
          v-for="test in testRows"
          :key="test.key"
          class="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
        >
          <div class="min-w-0">
            <p class="font-semibold">{{ test.name }} · {{ test.origin }}</p>
            <code class="break-all text-xs text-ink-secondary">{{ test.reference }}</code>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <time :datetime="test.at" class="text-ink-secondary">{{ test.when }}</time>
            <span class="rounded-full bg-plane px-2.5 py-1 text-xs font-semibold">{{ test.label }}</span>
          </div>
        </li>
      </ul>
    </section>

    <ChartCard title="Klikken per dag" subtitle="Nederlandse kalenderdagen na filtering" :table="dayChart.table" :empty="periodTotal ? '' : 'Nog geen klikken in deze periode.'">
      <EChart :option="dayChart.option" label="Klikken per dag" />
    </ChartCard>

    <div class="grid gap-4 xl:grid-cols-2">
      <ChartCard title="Per aanbieder" :table="providerChart.table" :empty="periodTotal ? '' : 'Nog geen klikken.'">
        <EChart :option="providerChart.option" label="Klikken per aanbieder" />
      </ChartCard>
      <ChartCard title="Per plek op de site" subtitle="Welke knop het meest wordt gebruikt" :table="sourceChart.table" :empty="periodTotal ? '' : 'Nog geen klikken.'">
        <EChart :option="sourceChart.option" label="Klikken per plek op de site" />
      </ChartCard>
    </div>

    <section v-if="parks.length" class="rounded-2xl bg-surface ring-1 ring-line" aria-labelledby="clicked-parks-title">
      <h2 id="clicked-parks-title" class="border-b border-line px-4 py-3 font-semibold sm:px-5">Meest aangeklikte parken</h2>
      <table class="w-full text-left text-sm">
        <thead class="text-ink-secondary">
          <tr class="border-b border-line">
            <th scope="col" class="px-4 py-2.5 font-medium sm:px-5">Park</th>
            <th scope="col" class="px-4 py-2.5 text-right font-medium sm:px-5">Klikken</th>
          </tr>
        </thead>
        <tbody class="tabular-nums">
          <tr v-for="park in parks" :key="park.parkCode" class="border-b border-line last:border-0 hover:bg-hover">
            <th scope="row" class="px-4 py-2 font-normal sm:px-5">
              <RouterLink :to="park.to" class="font-medium text-accent hover:underline">{{ park.name ?? park.parkCode }}</RouterLink>
              <span class="block text-xs text-ink-secondary">{{ park.provider }}</span>
            </th>
            <td class="px-4 py-2 text-right font-semibold sm:px-5">{{ count(park.clicks) }}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="flex flex-col gap-4" aria-labelledby="sales-title">
      <div>
        <h2 id="sales-title" class="text-lg font-semibold">Boekingen via TradeTracker</h2>
        <p v-if="sales" class="text-sm text-ink-secondary">{{ checked }}.</p>
        <p v-else class="text-sm text-ink-secondary">
          Nog niet gekoppeld. Draai <code>scripts/setup-tradetracker.sh</code>; daarna staan hier na elke prijsronde de boekingen en de commissie.
        </p>
      </div>
      <template v-if="sales">
        <div class="grid gap-3 sm:grid-cols-3">
          <StatTile v-for="tile in salesTiles" :key="tile.label" v-bind="tile" />
        </div>
        <p v-if="!bookings.length" class="rounded-2xl bg-surface px-4 py-3 text-sm text-ink-secondary ring-1 ring-line">Nog geen boekingen geregistreerd.</p>
        <div v-else class="overflow-x-auto rounded-2xl bg-surface ring-1 ring-line">
          <table class="w-full min-w-xl text-left text-sm">
            <thead class="text-ink-secondary">
              <tr class="border-b border-line">
                <th scope="col" class="px-4 py-2.5 font-medium sm:px-5">Geboekt</th>
                <th scope="col" class="px-4 py-2.5 font-medium">Park en plek</th>
                <th scope="col" class="px-4 py-2.5 text-right font-medium">Bedrag</th>
                <th scope="col" class="px-4 py-2.5 text-right font-medium">Commissie</th>
                <th scope="col" class="px-4 py-2.5 font-medium sm:px-5">Status</th>
              </tr>
            </thead>
            <tbody class="tabular-nums">
              <tr v-for="booking in bookings" :key="booking.id" class="border-b border-line last:border-0" :class="booking.rejected && 'text-ink-secondary'">
                <td class="px-4 py-2 whitespace-nowrap sm:px-5">{{ booking.when }}</td>
                <td class="px-4 py-2">
                  <RouterLink v-if="booking.to" :to="booking.to" class="font-medium text-accent hover:underline">{{ booking.parkName }}</RouterLink>
                  <span class="block text-xs text-ink-secondary">{{ [booking.campaign, booking.place].filter(Boolean).join(' · ') }}</span>
                </td>
                <td class="px-4 py-2 text-right">{{ booking.order }}</td>
                <td class="px-4 py-2 text-right font-semibold">{{ booking.fee }}</td>
                <td class="px-4 py-2 sm:px-5">{{ booking.status }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
    </section>
  </div>
</template>
