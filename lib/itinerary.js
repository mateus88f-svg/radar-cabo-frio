// Monta itinerários Cabo Frio <-> mundo com conexão em São Paulo.
// - "protected": bilhete único (ex.: LATAM CFB-GRU-LIS): a companhia garante a conexão.
// - "self": dois bilhetes separados (autoconexão), podendo misturar companhias e
//   trocar de aeroporto em SP (GRU, CGH, VCP). Só entram combinações com tempo realista.
import { GROUND_MIN, SP_HUBS, CARRIERS, isBrazil } from './airports.js';
import { minutesBetween, dateOf } from './time.js';
import { bestPayment, allPoints, toPoints } from './points.js';
import { hash } from './util.js';

const isIntlLeg = (leg) => leg.segments.some((s) => !isBrazil(s.origin) || !isBrazil(s.destination));

export function connectionInfo(arrLeg, depLeg, settings) {
  const a = arrLeg.destination;
  const b = depLeg.origin;
  const ground = a === b ? 0 : (GROUND_MIN[`${a}>${b}`] ?? 120);
  const intl = isIntlLeg(depLeg);
  const required = settings.deplaneMin + ground + (intl ? settings.bufferIntlMin : settings.bufferDomMin);
  const gap = minutesBetween(arrLeg.arriveAt, depLeg.departAt);
  const slack = gap - required;
  return {
    at: a === b ? a : `${a}→${b}`, from: a, to: b, gap, required, ground, slack, intl,
    changeAirport: a !== b,
    overnight: gap >= 360 && dateOf(depLeg.departAt) !== dateOf(arrLeg.arriveAt),
    risk: slack < 45 ? 'apertada' : slack < 150 ? 'ok' : 'folgada',
    protected: false,
  };
}

function protectedConnection(leg) {
  const i = leg.segments.findIndex((s) => SP_HUBS[s.destination]);
  if (i < 0 || i === leg.segments.length - 1) return null;
  const s1 = leg.segments[i];
  const s2 = leg.segments[i + 1];
  const gap = minutesBetween(s1.arriveAt, s2.departAt);
  return {
    at: s1.destination === s2.origin ? s1.destination : `${s1.destination}→${s2.origin}`,
    from: s1.destination, to: s2.origin, gap, required: 0, ground: 0, slack: gap,
    intl: !isBrazil(s2.destination) || !isBrazil(s2.origin), changeAirport: s1.destination !== s2.origin,
    overnight: gap >= 360 && dateOf(s2.departAt) !== dateOf(s1.arriveAt), risk: 'protegida', protected: true,
  };
}

export function buildItinerary(legs, type, connection, settings) {
  const pay = bestPayment(legs, settings);
  if (!pay) return null;
  const cash = legs.every((l) => Number.isFinite(l.cash)) ? legs.reduce((s, l) => s + l.cash, 0) : null;
  const carriers = [...new Set(legs.flatMap((l) => l.carriers))];
  const durationMin = legs.reduce((s, l) => s + (l.durationMin || 0), 0) + (type === 'self' ? connection.gap : 0);
  const typicalParts = legs.map((l) => (l.typical ? (l.typical[0] + l.typical[1]) / 2 : null));
  return {
    id: hash(legs.map((l) => l.key).join('|')).toString(36),
    type, legs, connection, carriers,
    carrierNames: carriers.map((c) => CARRIERS[c] || c),
    mixed: carriers.length > 1,
    origin: legs[0].origin, destination: legs.at(-1).destination,
    departAt: legs[0].departAt, arriveAt: legs.at(-1).arriveAt, durationMin,
    cash, effective: pay.effective, payment: pay,
    allPoints: allPoints(legs, settings),
    pointsEquivalent: { program: settings.preferredProgram, points: toPoints(pay.effective, settings.preferredProgram, settings) },
    typicalHint: legs.some((l) => l.typical) ? typicalParts : null,
  };
}

export function composeItineraries(firstLegs, secondLegs, settings, { mix = true } = {}) {
  const out = [];
  for (const f of firstLegs) {
    for (const s of secondLegs) {
      if (!SP_HUBS[f.destination] || !SP_HUBS[s.origin]) continue;
      const conn = connectionInfo(f, s, settings);
      if (conn.slack < 0 || conn.gap > settings.maxLayoverHours * 60) continue;
      const carriers = new Set([...f.carriers, ...s.carriers]);
      if (!mix && carriers.size > 1) continue;
      const it = buildItinerary([f, s], 'self', conn, settings);
      if (it) out.push(it);
    }
  }
  return out;
}

export function protectedItineraries(legs, settings) {
  return legs
    .map((l) => {
      const conn = protectedConnection(l);
      return conn ? buildItinerary([l], 'protected', conn, settings) : null;
    })
    .filter(Boolean);
}
