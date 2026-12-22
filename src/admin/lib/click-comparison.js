import { providerName } from '../../lib/providers.js';
import { count } from '../useRounds.js';

const timestamp = new Intl.DateTimeFormat('nl-NL', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Amsterdam',
});

const statuses = {
  reconciling: ['In verwerking', 'De kliktransacties en het campagnetotaal sluiten nog niet op elkaar aan. We wachten met vergelijken.', 'bg-plane text-ink-secondary'],
  missing: ['Controleer tracking', 'Na 24 uur meldt TradeTracker nog geen klikken. Controleer de link en campagne.', 'bg-warning-wash text-warning-ink'],
  stale: ['Verouderd', 'De laatste succesvolle controle is meer dan 24 uur geleden.', 'bg-warning-wash text-warning-ink'],
  unavailable: ['Geen rapport', 'Er is nog geen TradeTracker-rapport voor deze periode.', 'bg-plane text-ink-secondary'],
  registered: ['Geregistreerd', 'TradeTracker heeft klikken ontvangen.', 'bg-good-wash text-good-ink'],
  pending: ['In afwachting', 'Wacht op de volgende controle of de verwerking van recente klikken.', 'bg-plane text-ink-secondary'],
  empty: ['Nog geen klikken', 'Er zijn nog geen gefilterde affiliateklikken voor deze periode.', 'bg-plane text-ink-secondary'],
};

const metric = (value) => value === null ? '–' : count(value);
export const checkedTime = (time) => timestamp.format(new Date(time));

const testLabels = { probable: 'Vermoedelijke test', local: 'Doorgestuurd', accepted: 'Geaccepteerd', pending: 'In afwachting', rejected: 'Afgewezen' };

export function testRegistration(row, index) {
  return {
    key: `${row.origin}-${row.at}-${index}`, name: providerName(row.provider), origin: row.origin, at: row.at,
    when: checkedTime(row.at), label: testLabels[row.status] ?? 'Onbekend', reference: row.reference || 'Geen referentie · gelijktijdig met een test',
  };
}

export function providerComparison(row) {
  const [label, explanation, tone] = statuses[row.status];
  const direct = row.clicks - row.affiliate;
  const pending = row.affiliate - row.synced;
  const detail = pending > 0 && row.overall !== null ? ` Nog ${count(pending)} na de laatste controle.` : '';
  return {
    id: row.provider, name: providerName(row.provider), label, tone, explanation: explanation + detail,
    since: checkedTime(row.since), local: count(row.affiliate), visitors: count(row.affiliateVisitors),
    remote: metric(row.overall), unique: metric(row.unique),
    excluded: direct > 0 ? `${count(direct)} directe ${direct === 1 ? 'klik' : 'klikken'} buiten de vergelijking.` : '',
  };
}
