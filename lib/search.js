import { CONFIG, today } from './config.js';
import { SP_HUBS } from './airports.js';
import { addDays, weekday, dateRange } from './time.js';
import { composeItineraries, protectedItineraries, buildItinerary } from './itinerary.js';
import { baseline, scoreDeal, priorFor, routeKey, typicalFromItinerary } from './deals.js';

const ALL_HUBS = Object.keys(SP_HUBS);
export const cfbFlies = (date) => CONFIG.cfbWeekdays.includes(weekday(date));

async function settle(promises, errors) {
  const res = await Promise.allSettled(promises);
  return res.flatMap((r) => {
    if (r.status === 'fulfilled') return r.value;
    errors.push(r.reason?.message || String(r.reason));
    return [];
  });
}

export async function searchDay(source, settings, { dest, date, direction = 'out', hubs = ALL_HUBS, mix = true, cabin = 'economy', asOf }) {
  const errors = [];
  const q = (origin, destination, d) => source.search({ origin, destination, date: d, cabin, asOf });
  let itineraries = [];
  if (SP_HUBS[dest]) {
    // Cabo Frio <-> São Paulo: só o trecho em si, sem conexão
    const legs = await settle([direction === 'out' ? q('CFB', dest, date) : q(dest, 'CFB', date)], errors);
    itineraries = legs.map((l) => buildItinerary([l], 'direct', null, settings)).filter(Boolean);
  } else if (direction === 'out') {
    const first = await settle(CONFIG.leg1Hubs.map((h) => q('CFB', h, date)), errors);
    if (!first.length) return { itineraries, errors, note: 'Sem voo saindo de Cabo Frio nesta data' };
    const [second, thru] = await Promise.all([
      settle(hubs.flatMap((h) => [q(h, dest, date), q(h, dest, addDays(date, 1))]), errors),
      settle([q('CFB', dest, date)], errors),
    ]);
    itineraries = [...protectedItineraries(thru, settings), ...composeItineraries(first, second, settings, { mix })];
  } else {
    const backDays = [date, addDays(date, 1), addDays(date, 2)].filter(cfbFlies);
    const [first, second, thru] = await Promise.all([
      settle(hubs.map((h) => q(dest, h, date)), errors),
      settle(backDays.flatMap((d) => CONFIG.leg1Hubs.map((h) => q(h, 'CFB', d))), errors),
      settle([q(dest, 'CFB', date)], errors),
    ]);
    itineraries = [...protectedItineraries(thru, settings), ...composeItineraries(first, second, settings, { mix })];
  }
  // Para cada voo principal, fica só a melhor combinação (evita repetir o mesmo voo)
  const best = new Map();
  for (const it of itineraries) {
    const main = direction === 'out' ? it.legs.at(-1) : it.legs[0];
    const k = it.type === 'protected' ? it.id : main.key;
    if (!best.has(k) || best.get(k).effective > it.effective) best.set(k, it);
  }
  return { itineraries: [...best.values()], errors };
}

export function evaluate(observations, its, { dest, direction, cabin, date, now }) {
  const route = routeKey(direction, dest, cabin);
  const prior = priorFor(dest, cabin);
  const typicals = its.map((it) => typicalFromItinerary(it, cabin)).filter(Number.isFinite);
  const typical = typicals.length ? typicals.reduce((a, b) => a + b, 0) / typicals.length : null;
  const base = baseline(observations, route, { travelDate: date, prior, typical, now, excludeAfter: now });
  for (const it of its) {
    it.travelDate = date;
    it.deal = scoreDeal(it.cash, base);
  }
  return base;
}

export async function searchTrip(source, { observations = [], settings }, { dest, date, flex = 0, direction = 'out', hubs = ALL_HUBS, mix = true, cabin = 'economy' }) {
  const now = Date.now();
  const all = dateRange(date, Math.min(Number(flex) || 0, 7)).filter((d) => d >= today());
  const dates = direction === 'out' ? all.filter(cfbFlies) : all;
  const skipped = all.filter((d) => !dates.includes(d));
  const calendar = [];
  const errors = [];
  let itineraries = [];
  let base = null;
  for (const d of dates) {
    const day = await searchDay(source, settings, { dest, date: d, direction, hubs, mix, cabin });
    errors.push(...day.errors);
    const b = evaluate(observations, day.itineraries, { dest, direction, cabin, date: d, now });
    if (d === date || !base) base = b;
    const cheapest = day.itineraries.reduce((m, it) => (!m || it.cash < m.cash ? it : m), null);
    calendar.push({ date: d, cash: cheapest?.cash ?? null, effective: cheapest ? Math.min(...day.itineraries.map((i) => i.effective)) : null, level: cheapest?.deal?.level ?? null, count: day.itineraries.length });
    itineraries.push(...day.itineraries);
  }
  itineraries.sort((a, b) => a.effective - b.effective || a.durationMin - b.durationMin);
  return {
    route: routeKey(direction, dest, cabin), dest, direction, cabin, dates, skipped,
    cfbWeekdays: CONFIG.cfbWeekdays, baseline: base, calendar,
    itineraries: itineraries.slice(0, 80), total: itineraries.length,
    errors: [...new Set(errors)], searchedAt: now,
  };
}
