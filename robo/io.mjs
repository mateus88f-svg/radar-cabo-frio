// Leitura e gravação dos arquivos JSON do repositório (o "banco de dados" do site).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configure, mergeSettings, CONFIG } from '../lib/config.js';
import { DEFAULT_WATCHLIST } from '../lib/airports.js';
import { emptyAwards } from '../lib/awards.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function readJson(rel, fallback) {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) return structuredClone(fallback);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    console.warn(`Aviso: ${rel} inválido (${e.message}); usando padrão.`);
    return structuredClone(fallback);
  }
}

// Listas grandes: um item por linha (diffs pequenos no git)
const rows = (arr) => (arr.length ? `[\n${arr.map((x) => JSON.stringify(x)).join(',\n')}\n]\n` : '[]\n');

export function writeJson(rel, data, { compactRows = false } = {}) {
  const file = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, compactRows && Array.isArray(data) ? rows(data) : `${JSON.stringify(data, null, 1)}\n`);
}

export function loadConfig() {
  const cfg = readJson('config.json', {});
  configure(cfg.radar || {});
  const watchlist = (cfg.watchlist?.length ? cfg.watchlist : DEFAULT_WATCHLIST.map((dest) => ({ dest })))
    .map((w, i) => ({
      id: w.id ?? i + 1, dest: String(w.dest).toUpperCase(), direction: w.direction === 'back' ? 'back' : 'out',
      cabin: w.cabin || 'economy', horizon_days: Number(w.horizon_days) || CONFIG.horizonDays,
      max_price: Number(w.max_price) || null, enabled: w.enabled !== false,
    }));
  return { cfg, watchlist, settings: mergeSettings(cfg.settings) };
}

export function loadDb() {
  const { cfg, watchlist, settings } = loadConfig();
  const state = readJson('data/estado.json', {});
  return {
    cfg, watchlist, settings,
    observations: readJson('data/historico.json', []),
    alerts: readJson('data/alertas.json', []),
    recent: state.recent || [],
    state: { cache: state.cache || {}, usage: state.usage || null, cursors: state.cursors || {}, lastScan: state.lastScan || {}, watchCursor: state.watchCursor || 0, telegramHello: state.telegramHello || null, mode: state.mode || null },
    awards: readJson('data/premios.json', emptyAwards()),
  };
}

export function saveState(db) {
  writeJson('data/estado.json', { ...db.state, recent: db.recent });
}

export const isDemo = () => !process.env.SERPAPI_KEY?.trim();
