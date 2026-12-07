// Busca sob demanda pedida pela página (aba "Buscar voos").
// A página dispara o workflow "buscar" com os parâmetros; o resultado vai para data/buscas/<id>.json.
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG } from '../lib/config.js';
import { SP_HUBS, CABIN_LABEL } from '../lib/airports.js';
import { demoProvider } from '../lib/providers/demo.js';
import { serpapiProvider } from '../lib/providers/serpapi.js';
import { createFlightSource, pruneCache } from '../lib/source.js';
import { searchTrip } from '../lib/search.js';
import { history } from '../lib/deals.js';
import { loadDb, saveState, writeJson, isDemo, ROOT } from './io.mjs';

const p = {
  id: process.env.BUSCA_ID || '', dest: (process.env.BUSCA_DEST || '').toUpperCase(), date: process.env.BUSCA_DATE || '',
  flex: Number(process.env.BUSCA_FLEX || 0), dir: process.env.BUSCA_DIR === 'back' ? 'back' : 'out',
  cabin: CABIN_LABEL[process.env.BUSCA_CABIN] ? process.env.BUSCA_CABIN : 'economy',
  hubs: String(process.env.BUSCA_HUBS || 'GRU,CGH,VCP').split(',').filter((h) => SP_HUBS[h]),
  mix: process.env.BUSCA_MIX !== '0',
};
if (!/^[a-z0-9-]{6,40}$/.test(p.id)) throw new Error('id de busca inválido');
const out = `data/buscas/${p.id}.json`;

const demo = isDemo();
const db = loadDb();
let result;
try {
  if (!/^[A-Z]{3}$/.test(p.dest)) throw new Error('Destino inválido (use o código IATA, ex.: LIS)');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date)) throw new Error('Data inválida');
  const provider = demo ? demoProvider : serpapiProvider(process.env.SERPAPI_KEY.trim());
  const source = createFlightSource(provider, { state: db.state, awards: db.awards });
  const res = await searchTrip(source, { observations: db.observations, settings: db.settings }, {
    dest: p.dest, date: p.date, flex: Math.min(Math.max(p.flex, 0), 5), direction: p.dir, hubs: p.hubs.length ? p.hubs : ['GRU'], mix: p.mix, cabin: p.cabin,
  });
  result = { ok: true, demo, provider: provider.label, params: p, ...res, history: history(db.observations, res.route, 30), settings: db.settings, usage: db.state.usage, maxPerDay: CONFIG.maxApiCallsPerDay };
} catch (e) {
  result = { ok: false, demo, params: p, error: e.message };
}
writeJson(out, result);

// Limpa buscas com mais de 2 dias (o id começa com o horário em base 36)
const dir = path.join(ROOT, 'data/buscas');
for (const f of fs.readdirSync(dir)) {
  const born = parseInt(f.split('-')[0], 36);
  if (Number.isFinite(born) && Date.now() - born > 2 * 86400000) fs.rmSync(path.join(dir, f));
}
pruneCache(db.state);
saveState(db);
console.log(result.ok ? `Busca ${p.id}: ${result.total} combinações (${p.dest}, ${p.date})` : `Busca ${p.id} falhou: ${result.error}`);
