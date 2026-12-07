// Cache de resgates em pontos: o mesmo modelo da Seats.aero, guardado em data/premios.json.
//   rota vigiada (por programa) -> disponibilidade (programa + rota + data, resumo por cabine)
//   -> viagens (voo a voo, com pontos e taxas).
// Um item fica velho depois de 3h; uma falha espera 15 min; bloqueio ou 3 falhas seguidas
// pausam o programa (15 → 30 → 60 min… até 6h).
// Quem alimenta o cache: o botão nos favoritos (captura feita por você no site) e,
// opcionalmente, o coletor local (robo/coletor-local.mjs).
import { DEST_BY_CODE, isBrazil } from './airports.js';
import { addDays, weekday } from './time.js';
import { CONFIG, today } from './config.js';

export const STALE_MIN = 180;
export const RETRY_AFTER_MIN = 15;

export const AWARD_PROGRAMS = {
  latampass: { name: 'LATAM Pass', carrier: 'LA', site: 'latamairlines.com' },
  smiles: { name: 'Smiles', carrier: 'G3', site: 'smiles.com.br' },
  azul: { name: 'Azul Fidelidade', carrier: 'AD', site: 'voeazul.com.br' },
};

export const emptyAwards = () => ({ version: 1, availability: {}, crawl: {}, programs: {} });

export const availabilityId = (program, origin, destination, date) => `${program}:${origin}-${destination}:${date}`;

// Resumo por cabine: menor preço ("saver"), maior preço ("raw"), assentos, direto, companhias
export function summarizeCabins(trips) {
  const cabins = {};
  for (const t of trips) {
    const c = (cabins[t.cabin] ||= { available: true, points: Infinity, pointsRaw: 0, taxes: null, seats: null, direct: false, airlines: [] });
    if (t.points < c.points) { c.points = t.points; c.taxes = t.taxes ?? null; c.seats = t.seats ?? null; }
    c.pointsRaw = Math.max(c.pointsRaw, t.points);
    c.direct ||= (t.stops ?? 0) === 0;
    for (const a of t.carriers || []) if (!c.airlines.includes(a)) c.airlines.push(a);
  }
  return cabins;
}

const cleanTrip = (t) => ({
  cabin: t.cabin || 'Y', flights: t.flights || [], carriers: t.carriers || [], departAt: t.departAt ?? null, arriveAt: t.arriveAt ?? null,
  stops: t.stops ?? null, points: Math.round(t.points), taxes: t.taxes ?? null, seats: t.seats ?? null,
});

// Grava o resultado de uma consulta (lista vazia = consultado, sem disponibilidade)
export function saveResult(data, { program, origin, destination, date, trips, source, at = Date.now() }) {
  const id = availabilityId(program, origin, destination, date);
  const valid = (trips || []).filter((t) => Number.isFinite(t.points) && t.points > 0).map(cleanTrip);
  if (valid.length) {
    valid.sort((a, b) => a.points - b.points);
    data.availability[id] = { id, program, origin, destination, date, cabins: summarizeCabins(valid), updatedAt: at, source, trips: valid };
  } else {
    delete data.availability[id];
  }
  data.crawl[id] = { updatedAt: at, status: 'succeeded', failCount: 0, retryAfter: null };
  const p = programStatus(data, program);
  data.programs[program] = { ...p, state: 'ok', consecutiveFailures: 0, cooldownUntil: null, lastSuccess: at, lastError: null };
  return id;
}

export function programStatus(data, program) {
  return data.programs[program] || { state: 'ok', consecutiveFailures: 0, cooldownUntil: null, lastSuccess: null, lastError: null };
}

export const inOutage = (data, program, now = Date.now()) => {
  const s = programStatus(data, program);
  return s.state === 'outage' && s.cooldownUntil > now;
};

// Registra uma falha; bloqueio (403/429/captcha) ou 3 falhas seguidas pausam o programa.
// Devolve os minutos de pausa (0 = não pausou).
export function markFailure(data, { program, origin, destination, date }, message, { blocked = false, at = Date.now() } = {}) {
  const id = availabilityId(program, origin, destination, date);
  const c = data.crawl[id] || {};
  data.crawl[id] = { ...c, status: 'failed', failCount: (c.failCount || 0) + 1, retryAfter: at + RETRY_AFTER_MIN * 60000 };
  const s = programStatus(data, program);
  const fails = s.consecutiveFailures + 1;
  if (blocked || fails >= 3) {
    const pauseMin = Math.min(15 * 2 ** Math.max(0, fails - 3), 360);
    data.programs[program] = { ...s, state: 'outage', consecutiveFailures: fails, cooldownUntil: at + pauseMin * 60000, lastError: message };
    return pauseMin;
  }
  data.programs[program] = { ...s, consecutiveFailures: fails, lastError: message };
  return 0;
}

export const isFresh = (crawl, now = Date.now()) => !!crawl?.updatedAt && now - crawl.updatedAt < STALE_MIN * 60000;

export function getAvailability(data, { origin, destination, date, from, to, program } = {}) {
  return Object.values(data?.availability || {})
    .filter((a) => (!origin || a.origin === origin) && (!destination || a.destination === destination)
      && (!date || a.date === date) && (!from || a.date >= from) && (!to || a.date <= to) && (!program || a.program === program))
    .sort((a, b) => a.date.localeCompare(b.date) || a.program.localeCompare(b.program));
}

// Rotas vigiadas por programa: CFB<->GRU (LATAM) + saídas de SP para os destinos do monitor
export function awardRoutes(watchlist) {
  const out = [
    { program: 'latampass', origin: 'CFB', destination: 'GRU', priority: 3 },
    { program: 'latampass', origin: 'GRU', destination: 'CFB', priority: 3 },
  ];
  const seen = new Set(out.map((r) => `${r.program}:${r.origin}-${r.destination}`));
  for (const w of watchlist.filter((x) => x.enabled)) {
    const d = DEST_BY_CODE[w.dest];
    if (!d) continue;
    for (const [program, p] of Object.entries(AWARD_PROGRAMS)) {
      if (!d.carriers.includes(p.carrier)) continue;
      const hubs = p.carrier === 'AD' ? ['VCP'] : d.region === 'nacional' && p.carrier === 'G3' ? ['GRU', 'CGH'] : ['GRU'];
      for (const h of hubs.filter((x) => d.from.includes(x))) {
        const r = w.direction === 'back' ? { program, origin: w.dest, destination: h, priority: 1 } : { program, origin: h, destination: w.dest, priority: 1 };
        const k = `${r.program}:${r.origin}-${r.destination}`;
        if (!seen.has(k)) { seen.add(k); out.push(r); }
      }
    }
  }
  return out;
}

export function datesFor(route, horizon = 120, now = Date.now()) {
  const start = addDays(today(now), 1);
  const dates = [];
  for (let i = 0; i < horizon; i++) {
    const d = addDays(start, i);
    if ((route.origin === 'CFB' || route.destination === 'CFB') && !CONFIG.cfbWeekdays.includes(weekday(d))) continue;
    dates.push(d);
  }
  return dates;
}

// Próximos itens a coletar de um programa: nunca coletados primeiro, depois os mais velhos
export function nextItems(data, routes, program, n, { horizon = 120, now = Date.now() } = {}) {
  const cands = [];
  for (const r of routes.filter((x) => x.program === program)) {
    for (const date of datesFor(r, horizon, now)) {
      const st = data.crawl[availabilityId(program, r.origin, r.destination, date)];
      if (isFresh(st, now)) continue;
      if (st?.retryAfter && st.retryAfter > now) continue;
      cands.push({ program, origin: r.origin, destination: r.destination, date, age: st?.updatedAt ? now - st.updatedAt : Infinity, priority: r.priority });
    }
  }
  cands.sort((a, b) => (b.age === a.age ? b.priority - a.priority : b.age - a.age) || a.date.localeCompare(b.date));
  return cands.slice(0, n);
}

// Anexa aos trechos de voo os resgates do cache: casa pelo número do voo; sem isso, pela companhia
export function attachFromCache(data, legs, { origin, destination, date }) {
  const rows = getAvailability(data, { origin, destination, date });
  if (!rows.length) return legs;
  for (const leg of legs) {
    const flights = leg.segments.map((s) => `${s.carrier}${s.flightNo}`);
    for (const row of rows) {
      const trips = row.trips.filter((t) => t.cabin === 'Y');
      let best = trips.find((t) => t.flights.length && t.flights.join() === flights.join());
      if (!best) {
        const y = row.cabins.Y;
        const anyFlightLevel = trips.some((t) => t.flights.length);
        if (!y || anyFlightLevel || !leg.carriers.some((c) => y.airlines.includes(c)) || (y.direct && leg.stops > 0 && !trips.some((t) => t.stops > 0))) continue;
        best = { points: y.points, taxes: y.taxes };
      }
      leg.awards = (leg.awards || []).filter((a) => a.program !== row.program);
      leg.awards.push({
        program: row.program, points: best.points,
        taxes: best.taxes ?? (leg.segments.every((s) => isBrazil(s.origin) && isBrazil(s.destination)) ? 50 : 300),
        taxesEstimated: best.taxes == null, source: row.source, updatedAt: row.updatedAt,
      });
    }
  }
  return legs;
}

// Junta capturas novas no cache (a mais recente de cada item vence) e apaga datas passadas
export function mergeAwards(base, incoming) {
  const out = { ...emptyAwards(), ...base, availability: { ...base.availability }, crawl: { ...base.crawl }, programs: { ...base.programs } };
  for (const [id, a] of Object.entries(incoming.availability || {})) {
    if (!out.crawl[id]?.updatedAt || a.updatedAt >= out.crawl[id].updatedAt) out.availability[id] = a;
  }
  for (const [id, c] of Object.entries(incoming.crawl || {})) {
    if (!out.crawl[id]?.updatedAt || (c.updatedAt || 0) >= out.crawl[id].updatedAt) {
      out.crawl[id] = c;
      if (c.status === 'succeeded' && !incoming.availability?.[id]) delete out.availability[id];
    }
  }
  for (const [p, s] of Object.entries(incoming.programs || {})) {
    const cur = out.programs[p];
    if (!cur || (s.lastSuccess || 0) >= (cur.lastSuccess || 0) || (s.cooldownUntil || 0) > (cur.cooldownUntil || 0)) out.programs[p] = s;
  }
  return pruneAwards(out);
}

export function pruneAwards(data, now = Date.now()) {
  const t = today(now);
  for (const [id, a] of Object.entries(data.availability)) if (a.date < t) delete data.availability[id];
  for (const id of Object.keys(data.crawl)) if (id.slice(-10) < t) delete data.crawl[id];
  return data;
}
