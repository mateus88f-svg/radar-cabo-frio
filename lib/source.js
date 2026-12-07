// Fonte de voos com cache, teto diário de chamadas pagas e resgates do cache anexados.
// `state` é um objeto simples gravado em data/estado.json: { cache: {chave: {v, exp}}, usage: {day, calls} }.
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

export function createFlightSource(provider, { state = { cache: {}, usage: null }, awards = null } = {}) {
  state.cache ||= {};
  const limit = limiter(4);
  const inflight = new Map();
  const errors = [];

  const bump = () => {
    if (state.usage?.day !== today()) state.usage = { day: today(), calls: 0 };
    state.usage.calls++;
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
