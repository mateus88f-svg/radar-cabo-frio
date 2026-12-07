// Monitor: percorre os destinos vigiados, consulta datas em rodízio, grava o histórico
// de preços e cria alertas quando surge oportunidade. Roda no robô do GitHub Actions.
//
// Trabalha sobre um objeto `db` simples, lido e gravado como JSON:
//   db.watchlist     lista de destinos vigiados (config.json)
//   db.settings      ajustes (config.json)
//   db.observations  histórico [{route, travelDate, observedAt, cash, effective, points, program}] (data/historico.json)
//   db.recent        resumos das últimas 36h, para o painel (data/painel.json)
//   db.alerts        últimos alertas (data/alertas.json)
//   db.state         {cache, usage, cursors, lastScan} (data/estado.json)
import { CONFIG, today } from './config.js';
import { DEST_BY_CODE, SP_HUBS, placeLabel } from './airports.js';
import { addDays } from './time.js';
import { searchDay, evaluate, cfbFlies } from './search.js';
import { routeKey, LEVELS } from './deals.js';
import { programName } from './points.js';
import { BudgetExceeded, callsToday, monitorAllowanceToday } from './source.js';

const fmtPoints = (parts) => parts.map((p) => `${p.points.toLocaleString('pt-BR')} ${p.name}`).join(' + ');

export function summarize(it) {
  return {
    id: it.id, type: it.type, travelDate: it.travelDate, cash: it.cash, effective: it.effective,
    departAt: it.departAt, arriveAt: it.arriveAt, durationMin: it.durationMin,
    carriers: it.carriers, carrierNames: it.carrierNames, mixed: it.mixed,
    connectionAt: it.connection?.at, overnight: it.connection?.overnight, protected: it.type === 'protected',
    legs: it.legs.map((l) => ({ origin: l.origin, destination: l.destination, departAt: l.departAt, arriveAt: l.arriveAt, carriers: l.carriers, cash: l.cash, flights: l.segments.map((s) => `${s.carrier} ${s.flightNo}`) })),
    allPoints: it.allPoints ? { parts: it.allPoints.parts, taxes: it.allPoints.taxes, excellent: it.allPoints.excellent } : null,
    pointsEquivalent: it.pointsEquivalent,
    payment: { cashPart: it.payment.cashPart, pointsParts: it.payment.pointsParts, taxes: it.payment.taxes },
    deal: it.deal, bookingUrl: it.legs.at(-1).bookingUrl,
  };
}

export function candidateDates(w, from = Date.now()) {
  const start = addDays(today(from), 2);
  const dates = [];
  for (let i = 0; i < (w.horizon_days || CONFIG.horizonDays); i++) {
    const d = addDays(start, i);
    if ((w.direction === 'back' && !SP_HUBS[w.dest]) || cfbFlies(d)) dates.push(d);
  }
  return dates;
}

export async function scanWatch(source, db, w, { asOf, record = true, alert = true, dates } = {}) {
  db.state.cursors ||= {};
  db.state.lastScan ||= {};
  const all = candidateDates(w, asOf ?? Date.now());
  if (!dates) {
    const k = CONFIG.monitorDatesPerTick;
    const cur = db.state.cursors[w.id] || 0;
    dates = Array.from({ length: Math.min(k, all.length) }, (_, i) => all[(cur + i) % all.length]);
    db.state.cursors[w.id] = (cur + k) % Math.max(all.length, 1);
    db.state.lastScan[w.id] = Date.now();
  }
  const found = [];
  const created = [];
  for (const date of dates) {
    const hubs = CONFIG.monitorHubs?.length ? CONFIG.monitorHubs : undefined;
    const day = await searchDay(source, db.settings, { dest: w.dest, date, direction: w.direction, cabin: w.cabin, asOf, hubs });
    if (!day.itineraries.length) continue;
    const now = asOf ?? Date.now();
    evaluate(db.observations, day.itineraries, { dest: w.dest, direction: w.direction, cabin: w.cabin, date, now });
    const best = day.itineraries.reduce((m, it) => (!m || it.cash < m.cash ? it : m), null);
    const sum = summarize(best);
    const route = routeKey(w.direction, w.dest, w.cabin);
    if (record) {
      const pts = best.allPoints?.parts?.[0];
      db.observations.push({ route, travelDate: date, observedAt: now, cash: best.cash, effective: best.effective, points: pts?.points ?? null, program: pts?.program ?? null });
      if (!asOf) db.recent.push({ ...sum, route, observedAt: now });
    }
    found.push(sum);
  }
  // No máximo um alerta por destino a cada varredura: o da data mais vantajosa
  if (alert && found.length) {
    const top = found.reduce((m, x) => ((x.deal?.pct ?? -1) > (m.deal?.pct ?? -1) ? x : m));
    const a = maybeAlert(db, w, top);
    if (a) created.push(a);
  }
  return { found, alerts: created };
}

export function maybeAlert(db, w, sum, now = Date.now()) {
  const settings = db.settings;
  const pct = sum.deal?.pct ?? 0;
  const underMax = w.max_price && sum.cash <= w.max_price;
  if (pct < settings.alertMinPct && !underMax && !sum.allPoints?.excellent) return null;
  if (pct < 0.05 && !underMax) return null; // resgate "excelente" só alerta se o preço também estiver bom
  const route = routeKey(w.direction, w.dest, w.cabin);
  const prev = db.alerts.filter((a) => a.route === route && a.travel_date === sum.travelDate && a.created_at > now - 24 * 3600e3)
    .sort((a, b) => b.created_at - a.created_at)[0];
  if (prev && sum.cash > prev.cash * 0.95) return null;
  const recent = db.alerts.filter((a) => a.route === route && a.created_at > now - 6 * 3600e3).map((a) => a.cash);
  if (recent.length && sum.cash > Math.min(...recent) * 0.97) return null; // mesma rota: só realerta se ficou mais barato
  const place = placeLabel(w.dest);
  const title = w.direction === 'back' ? `${place} → Cabo Frio` : `Cabo Frio → ${place}`;
  const level = pct >= settings.alertMinPct ? sum.deal.level : 'boa';
  const payload = {
    ...sum, label: pct >= settings.alertMinPct ? LEVELS[level].label : underMax ? `Abaixo do seu teto de R$ ${w.max_price}` : 'Resgate em pontos excelente',
    reference: sum.deal?.reference, dest: w.dest, direction: w.direction,
    pointsLine: sum.payment.pointsParts.length
      ? `${fmtPoints(sum.payment.pointsParts)} + R$ ${Math.round(sum.payment.cashPart + sum.payment.taxes)}`
      : `≈ ${sum.pointsEquivalent.points.toLocaleString('pt-BR')} pts ${programName(sum.pointsEquivalent.program)}`,
  };
  const alert = { id: `${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, created_at: now, route, travel_date: sum.travelDate, level, pct, cash: sum.cash, effective: sum.effective, title, payload };
  db.alerts.unshift(alert);
  return alert;
}

// Uma rodada completa do monitor. Devolve o status e os alertas novos.
// full: varre todos os destinos ligados, sem a cota do dia (o teto do mês continua valendo na fonte).
export async function runMonitor(source, db, { reason = 'agendado', demo = false, full = false } = {}) {
  const started = Date.now();
  let scanned = 0;
  let error = null;
  const alerts = [];
  try {
    // Destinos em rodízio: com cota pequena, cada rodada continua de onde a anterior parou.
    const watches = db.watchlist.filter((x) => x.enabled);
    const start = (db.state.watchCursor || 0) % Math.max(watches.length, 1);
    for (let i = 0; i < watches.length; i++) {
      if (!demo && !full) {
        const allowance = monitorAllowanceToday(db.state);
        if (callsToday(db.state) >= allowance) {
          if (i === 0) throw new BudgetExceeded(`Cota de hoje do monitor já usada (${allowance} consultas; o plano grátis da SerpApi tem ${CONFIG.maxApiCallsPerMonth} por mês). Continua amanhã.`);
          break;
        }
      }
      const idx = (start + i) % watches.length;
      const r = await scanWatch(source, db, watches[idx]);
      db.state.watchCursor = (idx + 1) % watches.length;
      scanned += r.found.length;
      alerts.push(...r.alerts);
    }
  } catch (e) {
    error = e instanceof BudgetExceeded ? e.message : `Erro no monitor: ${e.message}`;
  }
  pruneDb(db);
  return { lastRun: { at: started, ms: Date.now() - started, scanned, reason }, error, alerts, sourceErrors: source.errors?.slice(-5) || [] };
}

// Só no modo demonstração: simula 30 dias de histórico para o detector já ter referência.
export async function backfillDemo(source, db) {
  if (db.observations.length) return 0;
  let n = 0;
  const now = Date.now();
  for (const w of db.watchlist) {
    const dates = candidateDates(w, now).filter((_, i) => i % 3 === 0).slice(0, 14);
    for (let back = 30; back >= 1; back--) {
      const asOf = now - back * 86400000;
      const pick = dates.filter((_, i) => (i + back) % 3 === 0);
      n += (await scanWatch(source, db, w, { asOf, alert: false, dates: pick })).found.length;
    }
  }
  return n;
}

export function pruneDb(db, now = Date.now()) {
  db.observations = db.observations.filter((o) => o.observedAt > now - 60 * 86400000);
  db.recent = db.recent.filter((r) => r.observedAt > now - 36 * 3600e3 && r.travelDate >= today(now));
  db.alerts = db.alerts.slice(0, 100);
  return db;
}

// Painel de oportunidades: para cada rota, a data mais vantajosa vista nas últimas 36h
export function board(recent, now = Date.now()) {
  const latest = new Map();
  for (const r of [...recent].sort((a, b) => b.observedAt - a.observedAt)) {
    const k = `${r.route}|${r.travelDate}`;
    if (!latest.has(k) && r.travelDate >= today(now) && r.observedAt > now - 36 * 3600e3) latest.set(k, r);
  }
  const perRoute = new Map();
  for (const s of latest.values()) {
    const cur = perRoute.get(s.route);
    if (!cur || (s.deal?.pct ?? -1) > (cur.deal?.pct ?? -1)) perRoute.set(s.route, s);
  }
  return [...perRoute.values()].map((s) => {
    const code = s.route.startsWith('CFB-') ? s.route.slice(4).split(':')[0] : s.route.split('-')[0];
    const d = DEST_BY_CODE[code];
    return { ...s, dest: code, city: d?.city, country: d?.country, region: d?.region, direction: s.route.startsWith('CFB-') ? 'out' : 'back' };
  }).sort((a, b) => (b.deal?.pct ?? -1) - (a.deal?.pct ?? -1));
}
