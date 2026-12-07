// Fonte de voos com cache, teto diário de chamadas pagas e resgates do cache anexados.
// `state` é um objeto simples gravado em data/estado.json: { cache: {chave: {v, exp}}, usage: {day, calls, month, monthCalls} }.
import { CONFIG, today } from './config.js';
import { attachFromCache } from './awards.js';

export class BudgetExceeded extends Error {}

function limiter(max) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= max || !queue.length) return;
    active++;
    const { fn, resolve, reject } = queue.shift();
    fn().then(resolve, reject).finally(() => { active--; next(); });
  };
  return (fn) => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next(); });
}

export function callsToday(state) {
  return state.usage?.day === today() ? state.usage.calls : 0;
}

// Consultas do mês corrente (horário de Brasília). Registros antigos só tinham o dia.
export function callsThisMonth(state) {
  const m = today().slice(0, 7);
  const u = state.usage;
  if (!u) return 0;
  if (u.month === m) return u.monthCalls || 0;
  return u.day?.startsWith(m) ? u.calls || 0 : 0;
}

// Quanto o monitor pode gastar hoje: a fatia dele no que sobra do mês, dividida pelos dias que faltam.
export function monitorAllowanceToday(state) {
  const d = today();
  const [y, m, day] = d.split('-').map(Number);
  const daysLeft = new Date(Date.UTC(y, m, 0)).getUTCDate() - day + 1;
  const leftAtDayStart = CONFIG.maxApiCallsPerMonth - callsThisMonth(state) + callsToday(state);
  return Math.max(0, Math.floor((leftAtDayStart * CONFIG.monitorShare) / daysLeft));
}

export function createFlightSource(provider, { state = { cache: {}, usage: null }, awards = null } = {}) {
  state.cache ||= {};
  const limit = limiter(4);
  const inflight = new Map();
  const errors = [];

  const bump = () => {
    const d = today();
    state.usage = { day: d, calls: callsToday(state) + 1, month: d.slice(0, 7), monthCalls: callsThisMonth(state) + 1 };
  };
  const withAwards = (legs, q) => (awards ? attachFromCache(awards, legs, q) : legs);
  const copy = (x) => JSON.parse(JSON.stringify(x));

  async function search({ origin, destination, date, cabin = 'economy', asOf }) {
    if (date < today()) return [];
    const q = { origin, destination, date };
    if (!provider.paid) {
      const legs = await provider.search({ origin, destination, date, cabin, asOf });
      return asOf ? legs : withAwards(legs, q);
    }
    const key = `${provider.name}|${origin}|${destination}|${date}|${cabin}`;
    const hit = state.cache[key];
    if (hit && hit.exp > Date.now()) return withAwards(copy(hit.v), q);
    if (inflight.has(key)) return inflight.get(key).then((legs) => withAwards(copy(legs), q));
    if (callsThisMonth(state) >= CONFIG.maxApiCallsPerMonth) {
      throw new BudgetExceeded(`Limite mensal de ${CONFIG.maxApiCallsPerMonth} consultas à SerpApi atingido; volta no dia 1º.`);
    }
    if (callsToday(state) >= CONFIG.maxApiCallsPerDay) {
      throw new BudgetExceeded(`Limite diário de ${CONFIG.maxApiCallsPerDay} consultas à SerpApi atingido.`);
    }
    const p = limit(async () => {
      const legs = await provider.search({ origin, destination, date, cabin });
      bump();
      state.cache[key] = { v: legs, exp: Date.now() + CONFIG.cacheTtlMin * 60000 };
      return legs;
    })
      .catch((e) => {
        errors.push({ at: Date.now(), message: e.message });
        if (errors.length > 20) errors.shift();
        throw e;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p.then((legs) => withAwards(copy(legs), q));
  }

  return { search, provider, errors };
}

export function pruneCache(state, now = Date.now()) {
  for (const [k, v] of Object.entries(state.cache || {})) if (!(v.exp > now)) delete state.cache[k];
  return state;
}
