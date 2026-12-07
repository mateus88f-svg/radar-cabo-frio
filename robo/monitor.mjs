// Robô do monitor. Roda no GitHub Actions a cada 6h (ou pelo botão "Varrer agora" da página).
//   node robo/monitor.mjs
// Sem SERPAPI_KEY roda em MODO DEMONSTRAÇÃO (preços simulados, sinalizados na página).
import { CONFIG, configure } from '../lib/config.js';
import { demoProvider } from '../lib/providers/demo.js';
import { serpapiProvider } from '../lib/providers/serpapi.js';
import { createFlightSource, pruneCache, callsToday, callsThisMonth, monitorAllowanceToday } from '../lib/source.js';
import { runMonitor, backfillDemo, board } from '../lib/monitor.js';
import { routeKey } from '../lib/deals.js';
import { awardRoutes, AWARD_PROGRAMS, programStatus, inOutage, getAvailability } from '../lib/awards.js';
import { loadDb, saveState, writeJson, isDemo } from './io.mjs';
import { sendNotifications, telegramHello } from './notify.mjs';

const demo = isDemo();
const db = loadDb();
const mode = demo ? 'demo' : 'serpapi';
if (demo) configure({ monitorDatesPerTick: Math.max(CONFIG.monitorDatesPerTick, 3) });

// Trocou de simulação para preços reais (ou o contrário): o histórico antigo não serve mais
if (db.state.mode && db.state.mode !== mode) {
  console.log(`Fonte mudou de ${db.state.mode} para ${mode}: limpando histórico e alertas antigos.`);
  db.observations = []; db.recent = []; db.alerts = []; db.state.cache = {}; db.state.cursors = {};
}
db.state.mode = mode;

const provider = demo ? demoProvider : serpapiProvider(process.env.SERPAPI_KEY.trim());
const source = createFlightSource(provider, { state: db.state, awards: db.awards });

if (demo && !db.observations.length) {
  const n = await backfillDemo(source, db);
  console.log(`(demo) histórico simulado de 30 dias: ${n} observações`);
}

const reason = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' ? 'manual' : 'agendado';
const full = process.env.FULL_SCAN === 'true';
const result = await runMonitor(source, db, { reason: full ? 'varredura completa' : reason, demo, full });
const siteUrl = process.env.SITE_URL || '';
const notify = await sendNotifications(result.alerts, { demo, siteUrl });
const hello = await telegramHello(db.state, { siteUrl });
if (hello) notify.errors.push(hello);

pruneCache(db.state);
saveState(db);
writeJson('data/historico.json', db.observations, { compactRows: true });
writeJson('data/alertas.json', db.alerts, { compactRows: true });
writeJson('data/painel.json', {
  generatedAt: Date.now(),
  demo,
  provider: provider.label,
  board: board(db.recent.filter((r) => db.watchlist.some((w) => w.enabled && r.route === routeKey(w.direction, w.dest, w.cabin)))),
  monitor: {
    ...result.lastRun, error: result.error, intervalHours: Number(db.cfg.radar?.monitorIntervalHours) || 6,
    datesPerTick: CONFIG.monitorDatesPerTick, watching: db.watchlist.filter((w) => w.enabled).length,
  },
  usage: {
    day: db.state.usage?.day || null, calls: callsToday(db.state), max: CONFIG.maxApiCallsPerDay,
    month: callsThisMonth(db.state), monthMax: CONFIG.maxApiCallsPerMonth, monitorToday: monitorAllowanceToday(db.state),
  },
  sourceErrors: result.sourceErrors,
  notifications: { telegram: notify.telegram, webhook: notify.webhook, errors: notify.errors },
  awards: Object.fromEntries(Object.keys(AWARD_PROGRAMS).map((p) => [p, {
    ...programStatus(db.awards, p), outage: inOutage(db.awards, p),
    routes: awardRoutes(db.watchlist).filter((r) => r.program === p).length,
    withAvailability: getAvailability(db.awards, { program: p }).length,
  }])),
});

console.log(`Monitor (${mode}): ${result.lastRun.scanned} datas, ${result.alerts.length} alertas novos, ${callsToday(db.state)} consultas pagas hoje.`);
if (result.error) console.log(result.error);
if (notify.errors.length) console.log(`Falha ao notificar: ${notify.errors.join('; ')}`);
