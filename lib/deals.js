// Detector de oportunidades.
// "Oportunidade" = preço em dinheiro da viagem inteira bem abaixo do preço de referência
// da rota. A referência combina, nesta ordem de confiança:
//   1. histórico observado pelo próprio monitor (mediana, com peso maior para datas de
//      viagem próximas — respeita alta/baixa temporada);
//   2. faixa de preço "típica" que o Google Flights devolve para aquela rota e data;
//   3. preço de referência estático (lib/airports.js), só para o começo.
// O histórico é uma lista de observações { route, travelDate, observedAt, cash, effective }.
import { CFB_LEG, DEST_BY_CODE, CABIN_MULT, SP_HUBS } from './airports.js';
import { toMs } from './time.js';

export const LEVELS = {
  imperdivel: { label: 'Oportunidade imperdível', rank: 4 },
  otima: { label: 'Ótimo preço', rank: 3 },
  boa: { label: 'Bom preço', rank: 2 },
  normal: { label: 'Preço normal', rank: 1 },
  cara: { label: 'Acima do normal', rank: 0 },
};

export const routeKey = (direction, dest, cabin = 'economy') =>
  `${direction === 'back' ? `${dest}-CFB` : `CFB-${dest}`}${cabin === 'economy' ? '' : `:${cabin}`}`;

export function priorFor(dest, cabin = 'economy') {
  const d = DEST_BY_CODE[dest];
  const mult = CABIN_MULT[cabin] || 1;
  return Math.round((CFB_LEG.ref + (d?.ref ?? 2500)) * mult);
}

// Referência vinda da faixa típica do Google (soma dos trechos; trecho sem dado usa a referência estática)
export function typicalFromItinerary(it, cabin = 'economy') {
  if (!it?.typicalHint) return null;
  const mult = CABIN_MULT[cabin] || 1;
  if (it.type === 'protected') return it.typicalHint[0];
  return it.legs.reduce((s, leg, i) => {
    const t = it.typicalHint[i];
    if (t != null) return s + t;
    const isCfb = leg.origin === 'CFB' || leg.destination === 'CFB';
    const dest = isCfb ? null : DEST_BY_CODE[SP_HUBS[leg.destination] ? leg.origin : leg.destination];
    return s + (isCfb ? CFB_LEG.ref * mult : (dest?.ref ?? 2500) * mult);
  }, 0);
}

const quantile = (sorted, q) => {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};

export function baseline(observations, route, { travelDate, prior, typical = null, now = Date.now(), excludeAfter = null } = {}) {
  let rows = observations.filter((r) => r.route === route && r.observedAt > now - 60 * 86400000 && r.cash != null);
  if (excludeAfter) rows = rows.filter((r) => r.observedAt < excludeAfter);
  if (travelDate) {
    const near = rows.filter((r) => Math.abs(toMs(r.travelDate) - toMs(travelDate)) <= 30 * 86400000);
    if (near.length >= 6) rows = near;
  }
  // uma amostra por (data de viagem, dia observado): o menor preço visto
  const by = new Map();
  for (const r of rows) {
    const k = `${r.travelDate}|${Math.floor(r.observedAt / 86400000)}`;
    by.set(k, Math.min(by.get(k) ?? Infinity, r.cash));
  }
  const samples = [...by.values()].sort((a, b) => a - b);
  const n = samples.length;
  const median = quantile(samples, 0.5);
  const anchor = typical ?? prior;
  const anchorLabel = typical ? 'faixa típica do Google' : 'referência inicial';
  const w = typical ? Math.min(n / 15, 0.8) : Math.min(n / 10, 1);
  const value = n ? Math.round(w * median + (1 - w) * anchor) : Math.round(anchor);
  return {
    value, n, median: median && Math.round(median), p25: n ? Math.round(quantile(samples, 0.25)) : null,
    min: n ? samples[0] : null,
    source: !n ? anchorLabel : w >= 1 ? 'histórico do monitor' : `histórico do monitor + ${anchorLabel}`,
  };
}

export function scoreDeal(price, base) {
  if (!Number.isFinite(price) || !base?.value) return null;
  const pct = 1 - price / base.value;
  const level = pct >= 0.35 ? 'imperdivel' : pct >= 0.22 ? 'otima' : pct >= 0.12 ? 'boa' : pct > -0.1 ? 'normal' : 'cara';
  return {
    pct: Math.round(pct * 1000) / 1000, level, label: LEVELS[level].label, reference: base.value,
    savings: Math.round(base.value - price), recordLow: base.n >= 5 && price < base.min,
  };
}

// Menor preço visto por dia (para o gráfico)
export function history(observations, route, days = 30, now = Date.now(), dayOf = (t) => new Date(t - 3 * 3600e3).toISOString().slice(0, 10)) {
  const byDay = new Map();
  for (const r of observations) {
    if (r.route !== route || r.observedAt <= now - days * 86400000 || r.cash == null) continue;
    const day = dayOf(r.observedAt);
    const cur = byDay.get(day);
    if (!cur || r.cash < cur.cash) byDay.set(day, { day, cash: r.cash, effective: r.effective, travelDate: r.travelDate });
  }
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
}
