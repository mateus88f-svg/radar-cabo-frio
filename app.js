import * as gh from './gh.js';
import { CONFIG, configure, mergeSettings, today } from './lib/config.js';
import { DESTINATIONS, REGIONS, SP_HUBS, CARRIERS, CFB_LEG, CABIN_LABEL, DEFAULT_WATCHLIST } from './lib/airports.js';
import { PROGRAMS } from './lib/points.js';
import { history as routeHistory, routeKey } from './lib/deals.js';
import { searchTrip } from './lib/search.js';
import { demoProvider } from './lib/providers/demo.js';
import { createFlightSource } from './lib/source.js';
import { runMonitor, backfillDemo, board } from './lib/monitor.js';
import { AWARD_PROGRAMS, emptyAwards, mergeAwards, getAvailability, awardRoutes, datesFor, isFresh, availabilityId, inOutage, programStatus, saveResult } from './lib/awards.js';
import { siteSearchUrl } from './lib/sites.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = { display: 'radar.display', local: 'radar.config.local', pending: 'radar.premios.pendentes', seen: 'radar.alertas.vistos' };
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const lsSet = (k, v) => localStorage.setItem(k, JSON.stringify(v));

const meta = {
  destinations: DESTINATIONS.map(({ code, city, country, region }) => ({ code, city, country, region })),
  regions: REGIONS, hubs: SP_HUBS, carriers: CARRIERS, cfbLeg: CFB_LEG, programs: PROGRAMS, cabins: CABIN_LABEL,
};
const state = {
  config: null, painel: null, alertas: [], historico: null, premios: emptyAwards(),
  settings: null, watchlist: [], localSim: false, region: 'all', lastSearch: null, sort: 'best', onlyProtected: false, selectedDate: null,
};

// ---------- formatação ----------
const brl = (n) => (n == null ? '—' : `R$ ${Math.round(n).toLocaleString('pt-BR')}`);
const pts = (n) => Math.round(n).toLocaleString('pt-BR');
const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const MO = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const dParts = (iso) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return { y, m, d, wd: new Date(Date.UTC(y, m - 1, d)).getUTCDay() }; };
const fmtDate = (iso) => { const p = dParts(iso); return `${WD[p.wd]}, ${p.d} ${MO[p.m - 1]}`; };
const fmtTime = (iso) => iso.slice(11, 16);
const dayDiff = (a, b) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000);
const fmtDur = (min) => `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`;
const ago = (ms) => { const s = Math.round((Date.now() - ms) / 1000); if (s < 60) return 'agora'; if (s < 3600) return `há ${Math.round(s / 60)} min`; if (s < 86400) return `há ${Math.round(s / 3600)} h`; return `há ${Math.round(s / 86400)} d`; };
const hhmm = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const programName = (p) => PROGRAMS[p]?.name || AWARD_PROGRAMS[p]?.name || p;
const carrierName = (c) => CARRIERS[c] || c;
const placeName = (code) => {
  if (code === 'CFB') return 'Cabo Frio';
  if (SP_HUBS[code]) return SP_HUBS[code].name;
  return meta.destinations.find((d) => d.code === code)?.city || code;
};

function toast(msg, onClick) {
  const t = $('#toast');
  t.innerHTML = msg; t.hidden = false;
  t.onclick = () => { t.hidden = true; onClick?.(); };
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 7000);
}

// ---------- dados ----------
// Com token: lê direto do repositório (sem o atraso do GitHub Pages). Sem token: lê os arquivos publicados.
async function readData(path) {
  if (gh.canWrite()) {
    try { return await gh.readRepoJson(path); } catch (e) { console.warn(path, e.message); }
  }
  try {
    const res = await fetch(`${path}?t=${Date.now()}`, { cache: 'no-store' });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

function normalizeWatchlist(list) {
  return (list?.length ? list : DEFAULT_WATCHLIST.map((dest) => ({ dest }))).map((w, i) => ({
    id: w.id ?? i + 1, dest: w.dest, direction: w.direction === 'back' ? 'back' : 'out', cabin: w.cabin || 'economy',
    horizon_days: w.horizon_days || 150, max_price: w.max_price || null, enabled: w.enabled !== false,
  }));
}

function applyConfig(cfg) {
  state.config = cfg || {};
  configure(state.config.radar || {});
  const local = gh.canWrite() ? null : lsGet(LS.local, null);
  state.settings = mergeSettings(state.config.settings, local?.settings, { display: lsGet(LS.display, 'points') });
  state.watchlist = normalizeWatchlist(local?.watchlist || state.config.watchlist);
}

async function loadAll() {
  const [cfg, painel, alertas, premios] = await Promise.all([readData('config.json'), readData('data/painel.json'), readData('data/alertas.json'), readData('data/premios.json')]);
  applyConfig(cfg);
  state.premios = mergeAwards(premios || emptyAwards(), lsGet(LS.pending, emptyAwards()));
  if (painel) {
    state.painel = painel;
    state.alertas = alertas || [];
    state.localSim = false;
  } else {
    await simulateLocally();
  }
}

// Ainda não há dados do robô (site recém-criado ou aberto no PC): simula aqui mesmo, no navegador.
async function simulateLocally() {
  state.localSim = true;
  configure({ monitorDatesPerTick: 1 });
  const db = { watchlist: state.watchlist, settings: state.settings, observations: [], recent: [], alerts: [], state: { cache: {}, usage: null, cursors: {} } };
  // espalha as datas: cada destino começa num ponto diferente dos próximos meses
  state.watchlist.forEach((w, i) => (db.state.cursors[w.id] = 8 + ((i * 7) % 30)));
  const source = createFlightSource(demoProvider, { state: db.state, awards: state.premios });
  await backfillDemo(source, db);
  const r = await runMonitor(source, db, { reason: 'simulação', demo: true });
  state.historico = db.observations;
  state.alertas = db.alerts;
  state.painel = {
    generatedAt: Date.now(), demo: true, local: true, provider: 'Simulação no navegador', board: board(db.recent),
    monitor: { ...r.lastRun, error: r.error, intervalHours: 6, datesPerTick: 1, watching: state.watchlist.filter((w) => w.enabled).length },
    usage: { calls: 0, max: CONFIG.maxApiCallsPerDay }, notifications: {}, awards: {},
  };
}

async function loadHistory() {
  if (!state.historico) state.historico = (await readData('data/historico.json')) || [];
  return state.historico;
}

// Grava config.json no repositório (com token) ou só neste navegador
async function saveConfig(change, message) {
  if (gh.canWrite()) {
    const next = await gh.updateRepoJson('config.json', (cur) => change(structuredClone(cur)), message, {});
    applyConfig(next);
    return 'repo';
  }
  const cur = lsGet(LS.local, null) || { watchlist: state.watchlist, settings: state.config.settings || {} };
  const next = change(structuredClone(cur));
  lsSet(LS.local, { watchlist: next.watchlist, settings: next.settings });
  applyConfig(state.config);
  return 'local';
}
const savedWhere = (w) => (w === 'repo' ? 'Salvo no repositório. O robô usa na próxima rodada.' : 'Salvo só neste navegador: conecte o GitHub em Ajustes para o robô usar.');

// ---------- preço em pontos / dinheiro ----------
function pointsHeadline(x) {
  const p = x.payment;
  if (p?.pointsParts?.length) {
    const extra = (p.cashPart || 0) + (p.taxes || 0);
    return {
      main: p.pointsParts.map((pp) => `${pts(pp.points)} <span class="prog">${esc(pp.name)}</span>`).join('<br>'),
      sub: `+ ${brl(extra)} ${p.cashPart ? 'em dinheiro e taxas' : 'de taxas'}`,
    };
  }
  return { main: `≈ ${pts(x.pointsEquivalent.points)} pts`, sub: `equivalente em ${esc(programName(x.pointsEquivalent.program))} · melhor pagar em R$` };
}

function priceBlock(x) {
  const h = pointsHeadline(x);
  if (state.settings.display === 'cash') return `<div class="main">${brl(x.cash)}<small>só ida · 1 adulto</small></div><div class="alt">em pontos: ${h.main.replace(/<br>/g, ' + ')} ${h.sub}</div>`;
  return `<div class="main">${h.main}<small>${h.sub}</small></div><div class="alt">${brl(x.cash)} se pagar tudo em dinheiro</div>`;
}

function bigNumber(d) {
  if (state.settings.display === 'cash') return `${brl(d.cash)} <small>só ida</small>`;
  const h = pointsHeadline(d);
  return `${h.main}<small class="block">${h.sub} · ${brl(d.cash)} tudo em dinheiro</small>`;
}

function dealBadge(deal) {
  if (!deal) return '';
  const pct = Math.round(Math.abs(deal.pct) * 100);
  const txt = deal.level === 'normal' ? deal.label : deal.level === 'cara' ? `${pct}% acima` : `${deal.label} · −${pct}%`;
  return `<span class="badge ${deal.level}">${esc(txt)}</span>${deal.recordLow ? '<span class="badge record">Menor preço já visto</span>' : ''}`;
}

// ---------- abas ----------
function showTab(name, keepHash = false) {
  $$('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
  $$('.tab-panel').forEach((p) => (p.hidden = p.id !== `tab-${name}`));
  if (name === 'monitor') { renderWatchlist(); renderAlerts(); }
  if (name === 'deals') renderDeals();
  if (name === 'settings') renderSettings();
  if (name === 'awards') renderAwards();
  if (!keepHash) history.replaceState(null, '', `#${name}`);
}
$$('.tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

$$('.display-toggle button').forEach((b) => b.addEventListener('click', () => {
  state.settings.display = b.dataset.display;
  lsSet(LS.display, b.dataset.display);
  syncDisplayToggle();
  renderDeals();
  renderFeed();
  if (state.lastSearch) renderResults(state.lastSearch);
}));
const syncDisplayToggle = () => $$('.display-toggle button').forEach((b) => b.classList.toggle('on', b.dataset.display === state.settings.display));

// ---------- faixa de status ----------
function renderStatus() {
  const p = state.painel;
  const banner = $('#demo-banner');
  banner.hidden = !p.demo;
  $('#demo-why').innerHTML = p.local
    ? 'O robô ainda não gravou dados neste site, então a página está simulando tudo aqui no navegador.'
    : 'O robô está rodando sem chave da SerpApi. Cadastre o segredo <code>SERPAPI_KEY</code> no repositório para ver preços reais.';
  const l = $('#live');
  const m = p.monitor || {};
  const next = m.at ? m.at + (m.intervalHours || 6) * 3600e3 : null;
  const paused = /^(Cota de hoje|Limite mensal|Monitor pausado)/.test(m.error || '');
  l.className = `live ${m.error && !paused ? '' : 'ok'}`;
  $('#live-text').textContent = p.local ? 'simulação local' : paused ? `atualizado ${ago(p.generatedAt)} · em pausa até amanhã (cota grátis)` : m.error ? 'robô com erro' : `atualizado ${ago(p.generatedAt)}${next && next > Date.now() ? ` · próxima ~${hhmm(next)}` : ''}`;
  l.title = m.error || `Última rodada: ${m.at ? new Date(m.at).toLocaleString('pt-BR') : '—'}`;
}

// ---------- oportunidades ----------
function renderRegionFilter() {
  const regions = { all: 'Todos', ...meta.regions };
  $('#region-filter').innerHTML = Object.entries(regions).map(([k, v]) => `<button class="chip ${state.region === k ? 'on' : ''}" data-r="${k}">${esc(v)}</button>`).join('');
  $$('#region-filter .chip').forEach((c) => c.addEventListener('click', () => { state.region = c.dataset.r; renderRegionFilter(); renderDeals(); }));
}

function renderDeals() {
  // Só os destinos ligados no Monitor (um destino desligado some daqui na hora, sem esperar o robô)
  const watched = (d) => !state.watchlist?.length || state.watchlist.some((w) => w.enabled !== false && w.dest === d.dest && (w.direction || 'out') === d.direction);
  const deals = (state.painel?.board || []).filter(watched);
  const list = deals.filter((d) => state.region === 'all' || d.region === state.region);
  const grid = $('#deals-grid');
  if (!list.length) {
    grid.innerHTML = `<div class="empty card">Ainda sem dados para esta região. O robô varre a cada ${state.painel?.monitor?.intervalHours || 6} horas; adicione destinos na aba <strong>Monitor</strong>.</div>`;
    return;
  }
  grid.innerHTML = list.map((d) => {
    const hot = d.deal && ['imperdivel', 'otima'].includes(d.deal.level);
    const route = d.direction === 'back' ? `${esc(d.city)} → Cabo Frio` : `Cabo Frio → ${esc(d.city)}`;
    return `<article class="deal-card ${hot ? 'hot' : ''}" data-dest="${esc(d.dest)}" data-date="${esc(d.travelDate)}" data-dir="${esc(d.direction)}" tabindex="0">
      <div><div class="city">${esc(d.city || d.dest)}</div><div class="country">${route}</div></div>
      <div>${dealBadge(d.deal)}</div>
      <div class="big">${bigNumber(d)}</div>
      <div class="sub">${d.deal ? `Referência ${brl(d.deal.reference)} · economia de ${brl(Math.max(0, d.deal.savings))}` : ''}</div>
      <div class="meta">
        <span>📅 ${fmtDate(d.travelDate)} · ${esc(d.carrierNames.join(' + '))}</span>
        <span>${d.connectionAt ? `🔁 Conexão ${esc(d.connectionAt)} ${d.protected ? '· bilhete único' : '· autoconexão'}${d.overnight ? ' · pernoite em SP' : ''}` : '✈️ Voo sem conexão'}</span>
        <span>⏱ visto ${ago(d.observedAt)}</span>
      </div>
    </article>`;
  }).join('');
  $$('.deal-card').forEach((c) => c.addEventListener('click', () => openSearch(c.dataset.dest, c.dataset.date, c.dataset.dir)));
}

const seenAt = () => lsGet(LS.seen, 0);
function alertHtml(a) {
  const p = a.payload;
  return `<div class="alert-item ${a.created_at > seenAt() ? 'unread' : ''}" data-dest="${esc(p.dest)}" data-date="${esc(a.travel_date)}" data-dir="${esc(p.direction)}">
    <div class="row-between"><span class="t">${esc(a.title)}</span><span class="when">${ago(a.created_at)}</span></div>
    <div>${dealBadge(p.deal)}</div>
    <div>${fmtDate(a.travel_date)} · <strong>${state.settings.display === 'cash' ? brl(a.cash) : esc(p.pointsLine)}</strong> · ${state.settings.display === 'cash' ? esc(p.pointsLine) : brl(a.cash)}</div>
    <div class="muted small">${esc(p.carrierNames.join(' + '))} · ${p.connectionAt ? `conexão ${esc(p.connectionAt)}` : 'sem conexão'}</div>
  </div>`;
}
function bindAlertClicks(root) {
  $$('.alert-item', root).forEach((el) => el.addEventListener('click', () => openSearch(el.dataset.dest, el.dataset.date, el.dataset.dir)));
}
function renderFeed() {
  const unread = state.alertas.filter((a) => a.created_at > seenAt()).length;
  const c = $('#alert-count'); c.hidden = !unread; c.textContent = unread;
  if (state.alertas.length) $('#feed').innerHTML = state.alertas.slice(0, 25).map(alertHtml).join('');
  bindAlertClicks($('#feed'));
}

// ---------- busca ----------
function openSearch(dest, date, dir = 'out') {
  $('#f-dest').value = destLabel(dest);
  $('#f-date').value = date;
  $('#f-dir').value = dir;
  state.selectedDate = null;
  showTab('search');
  runSearch();
}
const destLabel = (code) => { const d = meta.destinations.find((x) => x.code === code); return d ? `${d.city} (${d.code})` : code; };
function parseDest(v) {
  const m = v.match(/\(([A-Z]{3})\)\s*$/i) || v.trim().match(/^([A-Z]{3})$/i);
  if (m) return m[1].toUpperCase();
  const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  return meta.destinations.find((d) => norm(d.city) === norm(v.trim()))?.code || null;
}

$('#search-form').addEventListener('submit', (e) => { e.preventDefault(); state.selectedDate = null; runSearch(); });

function searchParams() {
  return {
    dest: parseDest($('#f-dest').value), date: $('#f-date').value, flex: Number($('#f-flex').value), dir: $('#f-dir').value,
    cabin: $('#f-cabin').value, hubs: $$('input[name=hub]:checked').map((i) => i.value), mix: $('#f-mix').checked,
  };
}

async function runSearch({ simulate = false } = {}) {
  const p = searchParams();
  const out = $('#search-out');
  if (!p.dest) { out.innerHTML = `<div class="error-box">Não reconheci o destino. Escolha da lista ou digite o código do aeroporto (ex.: LIS).</div>`; return; }
  const btn = $('#search-form button[type=submit]'); btn.disabled = true;
  try {
    let res;
    if (state.painel.demo || simulate) {
      out.innerHTML = `<div class="loading"><span class="spinner"></span>Montando combinações via GRU, CGH e VCP (simulação)…</div>`;
      res = await simulatedSearch(p);
    } else if (!gh.canWrite()) {
      out.innerHTML = `<div class="card"><h2>Busca na hora precisa do robô</h2>
        <p>Os preços reais vêm da SerpApi, e só o robô do GitHub guarda essa chave. Para buscar daqui, conecte o GitHub em <a href="#settings" data-go="settings">Ajustes</a> (leva 2 minutos).</p>
        <p class="muted small">Enquanto isso, as oportunidades do monitor ficam na primeira aba, e você pode ver uma <button class="btn small" id="sim-instead">simulação desta busca</button>.</p></div>`;
      $('[data-go]', out).addEventListener('click', (e) => { e.preventDefault(); showTab('settings'); });
      $('#sim-instead').addEventListener('click', () => runSearch({ simulate: true }));
      return;
    } else {
      res = await robotSearch(p, out);
      if (!res) return;
    }
    state.lastSearch = res;
    renderResults(res);
  } catch (e) {
    out.innerHTML = `<div class="error-box">Erro na busca: ${esc(e.message)}</div>`;
  } finally { btn.disabled = false; }
}

async function simulatedSearch(p) {
  const observations = state.localSim ? state.historico : await loadHistory();
  const source = createFlightSource(demoProvider, { state: { cache: {} }, awards: state.premios });
  const res = await searchTrip(source, { observations, settings: state.settings }, { dest: p.dest, date: p.date, flex: p.flex, direction: p.dir, hubs: p.hubs.length ? p.hubs : ['GRU'], mix: p.mix, cabin: p.cabin });
  return { ...res, demo: true, history: routeHistory(observations, res.route, 30) };
}

// Pede a busca ao robô (workflow "buscar") e espera o arquivo de resultado aparecer
async function robotSearch(p, out) {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  await gh.dispatch('buscar.yml', { id, dest: p.dest, date: p.date, flex: String(p.flex), dir: p.dir, cabin: p.cabin, hubs: (p.hubs.length ? p.hubs : ['GRU']).join(','), mix: p.mix ? '1' : '0' });
  const started = Date.now();
  const cost = (p.flex * 2 + 1) * (p.hubs.length * 2 + 2);
  const tick = () => {
    out.innerHTML = `<div class="loading"><span class="spinner"></span>O robô está buscando ${esc(placeName(p.dest))} na SerpApi… ${Math.round((Date.now() - started) / 1000)} s
      <span class="muted small">(costuma levar 40 a 90 s · até ${cost} consultas · <a href="${gh.actionsUrl()}" target="_blank" rel="noopener">acompanhar no GitHub ↗</a>)</span></div>`;
  };
  tick();
  const timer = setInterval(tick, 1000);
  try {
    while (Date.now() - started < 6 * 60000) {
      await new Promise((r) => setTimeout(r, 6000));
      const res = await gh.readRepoJson(`data/buscas/${id}.json`);
      if (res) {
        if (!res.ok) throw new Error(res.error);
        return res;
      }
    }
    throw new Error('o robô não respondeu em 6 minutos. Veja o andamento na aba Actions do GitHub.');
  } finally { clearInterval(timer); }
}

function renderResults(r) {
  const out = $('#search-out');
  const title = r.direction === 'back' ? `${placeName(r.dest)} → Cabo Frio` : `Cabo Frio → ${placeName(r.dest)}`;
  let list = r.itineraries.filter((it) => !state.onlyProtected || it.type !== 'self');
  if (state.selectedDate) list = list.filter((it) => it.travelDate === state.selectedDate);
  const key = state.sort === 'cash' ? (it) => it.cash : state.sort === 'fast' ? (it) => it.durationMin : (it) => it.effective;
  list = [...list].sort((a, b) => key(a) - key(b));
  const errors = r.errors?.length ? `<div class="error-box">Algumas consultas falharam: ${r.errors.map(esc).join(' · ')}</div>` : '';
  const skipped = r.skipped?.length ? `<p class="muted small">Sem voo LATAM saindo de Cabo Frio em: ${r.skipped.map(fmtDate).join(', ')}. Datas puladas.</p>` : '';
  const demoNote = r.demo ? '<div class="demo-inline">Resultado <strong>simulado</strong>: não são preços reais.</div>' : `<p class="muted small">Busca feita pelo robô ${ago(r.searchedAt)} · ${esc(r.provider || '')}</p>`;
  const b = r.baseline;
  const mil = state.settings.milheiro[state.settings.preferredProgram] || 25;
  out.innerHTML = `${errors}${demoNote}
    <div class="results-head">
      <div class="card">
        <h2>${esc(title)} · ${r.total} combinações</h2>
        <div class="calendar">${r.calendar.map((c) => `<button class="cal-day lvl-${c.level || 'none'} ${c.count ? '' : 'off'} ${state.selectedDate === c.date ? 'on' : ''}" data-date="${c.date}" ${c.count ? '' : 'disabled'}>
          <div class="d">${fmtDate(c.date)}</div><div class="p">${c.count ? (state.settings.display === 'points' ? `${pts(Math.round((c.effective / mil) * 10) * 100)} pts` : brl(c.cash)) : 'sem voo'}</div>
          ${c.count && state.settings.display === 'points' ? `<div class="d">${brl(c.cash)}</div>` : ''}</button>`).join('')}</div>
        ${skipped}
      </div>
      <div class="card ref-box">
        <h2>Preço de referência da rota</h2>
        <div class="ref-line"><strong>${b ? brl(b.value) : '—'}</strong> só ida · fonte: ${esc(b?.source || '—')}${b?.n ? ` · ${b.n} amostras` : ''}${b?.min ? ` · menor visto ${brl(b.min)}` : ''}</div>
        ${chartSvg(r.history, b?.value)}
      </div>
    </div>
    <div class="toolbar">
      <label class="muted small">Ordenar
        <select id="sort"><option value="best">Melhor custo (pontos ou R$)</option><option value="cash">Menor preço em R$</option><option value="fast">Mais rápido</option></select></label>
      <label class="switch"><input id="only-prot" type="checkbox" ${state.onlyProtected ? 'checked' : ''}><span class="slider"></span><span>Só bilhete único</span></label>
      ${state.selectedDate ? `<button id="clear-date" class="btn ghost small">Mostrar todas as datas</button>` : ''}
      <span class="spacer"></span>
      <button id="watch-this" class="btn small">＋ Vigiar este destino</button>
    </div>
    ${list.length ? list.map(itinHtml).join('') : `<div class="empty card">Nenhuma combinação encontrada com esses filtros. Tente outra data, mais flexibilidade ou mais aeroportos de conexão.</div>`}`;
  $('#sort').value = state.sort;
  $('#sort').addEventListener('change', (e) => { state.sort = e.target.value; renderResults(r); });
  $('#only-prot').addEventListener('change', (e) => { state.onlyProtected = e.target.checked; renderResults(r); });
  $('#clear-date')?.addEventListener('click', () => { state.selectedDate = null; renderResults(r); });
  $$('.cal-day:not(.off)').forEach((c) => c.addEventListener('click', () => { state.selectedDate = state.selectedDate === c.dataset.date ? null : c.dataset.date; renderResults(r); }));
  $('#watch-this').addEventListener('click', () => addWatch({ dest: r.dest, direction: r.direction, cabin: r.cabin }));
  bindChart(out);
}

function legHtml(leg) {
  const plus = dayDiff(leg.departAt, leg.arriveAt);
  const via = leg.segments.length > 1 ? ` · via ${leg.segments.slice(0, -1).map((s) => s.destination).join(', ')}` : ' · direto';
  const awards = (leg.awards || []).filter((a) => a.source && a.source !== 'demo');
  return `<div class="leg">
    <div><div class="t">${fmtTime(leg.departAt)}</div><div class="ap">${leg.origin} · ${esc(placeName(leg.origin))}</div></div>
    <div class="mid"><div class="who">${esc(leg.carriers.map(carrierName).join(' + '))} · ${leg.segments.map((s) => `${s.carrier} ${s.flightNo}`).join(', ')}</div><div class="bar"></div><div>${fmtDate(leg.departAt)} · ${fmtDur(leg.durationMin)}${via}</div>
    ${awards.length ? `<div class="aw-src">${awards.map((a) => `🎯 ${pts(a.points)} ${esc(programName(a.program))} (capturado ${ago(a.updatedAt)})`).join(' · ')}</div>` : ''}</div>
    <div class="right"><div class="t">${fmtTime(leg.arriveAt)}${plus ? `<sup>+${plus}</sup>` : ''}</div><div class="ap">${leg.destination} · ${esc(placeName(leg.destination))}</div></div>
  </div>`;
}

function connHtml(c) {
  const where = c.changeAirport ? `troca de aeroporto <strong>${c.from} → ${c.to}</strong> (~${fmtDur(c.ground)} de carro)` : `em <strong>${c.from}</strong>`;
  const risk = c.protected ? 'conexão protegida pela companhia' : c.risk === 'apertada' ? '<span class="risk-apertada">⚠ conexão apertada</span>' : c.risk === 'ok' ? 'tempo suficiente' : 'tempo de sobra';
  return `<div class="conn">🔁 Conexão ${where} · <strong>${fmtDur(c.gap)}</strong>${c.overnight ? ' · 🌙 pernoite em São Paulo' : ''} · ${risk}${!c.protected ? ' · bagagem: retirar e despachar de novo' : ''}</div>`;
}

function payHtml(it) {
  const parts = it.payment.choice.map((c, i) => {
    const leg = it.legs[i];
    const name = it.legs.length > 1 ? `Trecho ${i + 1} (${leg.origin}–${leg.destination})` : 'Bilhete';
    if (c.kind === 'cash') return `${name}: <strong>${brl(c.brl)}</strong> em dinheiro`;
    const v = c.verdict === 'excelente' ? '<span class="ok">resgate excelente</span>' : c.verdict === 'bom' ? '<span class="ok">vale a pena</span>' : '';
    return `${name}: <strong>${pts(c.points)} ${esc(programName(c.program))}</strong> + ${brl(c.taxes)}${c.taxesEstimated ? ' (taxa estimada)' : ''}${c.cpm != null ? ` — rende R$ ${c.cpm.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}/milheiro` : ''} ${v}`;
  });
  const saving = it.cash - it.effective;
  const ap = it.allPoints && it.allPoints.choice.some((c, i) => it.payment.choice[i].kind !== 'award' || c.program !== it.payment.choice[i].program)
    ? `<br>🎯 Tudo em pontos: ${it.allPoints.parts.map((p) => `${pts(p.points)} ${esc(p.name)}`).join(' + ')} + ${brl(it.allPoints.taxes)} taxas` : '';
  return `<div class="pay">💡 <strong>Melhor forma de pagar:</strong> ${parts.join(' · ')}${saving > 20 ? ` <span class="ok">(economia de ${brl(saving)} vs. tudo em dinheiro)</span>` : ''}${ap}</div>`;
}

function splitProtected(it) {
  const segs = it.legs[0].segments;
  const i = segs.findIndex((s) => SP_HUBS[s.destination]);
  const a = { ...it.legs[0], segments: segs.slice(0, i + 1), arriveAt: segs[i].arriveAt, destination: segs[i].destination, carriers: [...new Set(segs.slice(0, i + 1).map((s) => s.carrier))], durationMin: Math.round((Date.parse(segs[i].arriveAt) - Date.parse(segs[0].departAt)) / 60000), awards: [] };
  const b = { ...it.legs[0], segments: segs.slice(i + 1), departAt: segs[i + 1].departAt, origin: segs[i + 1].origin, carriers: [...new Set(segs.slice(i + 1).map((s) => s.carrier))], durationMin: it.legs[0].durationMin - a.durationMin - it.connection.gap, awards: [] };
  return legHtml(a) + connHtml(it.connection) + legHtml(b);
}

function itinHtml(it) {
  const typeTag = it.type === 'direct' ? '<span class="tag protected">Bilhete único · sem conexão</span>'
    : it.type === 'protected' ? '<span class="tag protected">Bilhete único · conexão protegida</span>' : '<span class="tag self">Autoconexão · 2 bilhetes</span>';
  const legs = it.type === 'direct' ? legHtml(it.legs[0]) : it.type === 'protected' ? splitProtected(it) : legHtml(it.legs[0]) + connHtml(it.connection) + legHtml(it.legs[1]);
  return `<article class="itin">
    <div class="price">${priceBlock(it)}<div>${dealBadge(it.deal)}</div></div>
    <div class="body">
      <div class="tags">${typeTag}${it.mixed ? '<span class="tag mixed">Companhias misturadas</span>' : ''}<span class="tag">Total ${fmtDur(it.durationMin)}</span></div>
      ${legs}
      ${payHtml(it)}
      <div class="actions">${it.legs.map((l, i) => `<a class="btn small" href="${esc(l.bookingUrl)}" target="_blank" rel="noopener">Ver ${it.legs.length > 1 ? `trecho ${i + 1}` : 'voo'} ↗</a>`).join('')}</div>
    </div>
  </article>`;
}

// ---------- gráfico de histórico ----------
function chartSvg(points, ref) {
  if (!points?.length || points.length < 2) return `<p class="muted small">O histórico aparece aqui conforme o monitor coleta preços desta rota (só destinos vigiados).</p>`;
  const W = 520, H = 150, L = 46, R = 10, T = 12, B = 22;
  const vals = points.map((p) => p.cash).concat(ref ? [ref] : []);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.12 || hi * 0.1; lo -= pad; hi += pad;
  const x = (i) => L + (i / (points.length - 1)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const ticks = [lo + (hi - lo) * 0.15, (lo + hi) / 2, hi - (hi - lo) * 0.15];
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.cash).toFixed(1)}`).join(' ');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Menor preço observado por dia, últimos ${points.length} dias" data-points='${esc(JSON.stringify(points))}' data-geo='${JSON.stringify({ W, L, R })}'>
    ${ticks.map((t) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/><text class="axis-label" x="${L - 6}" y="${y(t) + 3}" text-anchor="end">${Math.round(t / 100) / 10}k</text>`).join('')}
    ${ref ? `<line class="ref" x1="${L}" x2="${W - R}" y1="${y(ref)}" y2="${y(ref)}"/><text class="ref-label" x="${W - R}" y="${y(ref) - 4}" text-anchor="end">referência ${brl(ref)}</text>` : ''}
    <path class="series" d="${d}"/>
    <text class="axis-label" x="${L}" y="${H - 6}">${fmtDate(points[0].day)}</text><text class="axis-label" x="${W - R}" y="${H - 6}" text-anchor="end">${fmtDate(points.at(-1).day)}</text>
    <line class="hover-line" y1="${T}" y2="${H - B}" visibility="hidden"/><circle class="hover-dot" r="4.5" visibility="hidden"/>
    <rect x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent" class="hit"/>
  </svg><p class="muted small" style="margin:0">Menor preço visto por dia (R$, só ida) nos últimos 30 dias.</p>`;
}

function bindChart(root) {
  const svg = $('.chart', root); if (!svg) return;
  const points = JSON.parse(svg.dataset.points); const geo = JSON.parse(svg.dataset.geo);
  const tip = $('#tooltip'); const line = $('.hover-line', svg); const dot = $('.hover-dot', svg);
  const path = $('.series', svg).getAttribute('d').split(/[ML]/).filter(Boolean).map((s) => s.split(',').map(Number));
  $('.hit', svg).addEventListener('mousemove', (e) => {
    const r = svg.getBoundingClientRect();
    const vx = ((e.clientX - r.left) / r.width) * geo.W;
    const i = Math.max(0, Math.min(points.length - 1, Math.round(((vx - geo.L) / (geo.W - geo.L - geo.R)) * (points.length - 1))));
    const [px, py] = path[i];
    line.setAttribute('x1', px); line.setAttribute('x2', px); line.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', px); dot.setAttribute('cy', py); dot.setAttribute('visibility', 'visible');
    tip.hidden = false; tip.innerHTML = `${fmtDate(points[i].day)}<br><strong>${brl(points[i].cash)}</strong> · viagem em ${fmtDate(points[i].travelDate)}`;
    tip.style.left = `${e.clientX + 12}px`; tip.style.top = `${e.clientY - 40}px`;
  });
  $('.hit', svg).addEventListener('mouseleave', () => { tip.hidden = true; line.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); });
}

// ---------- monitor ----------
function renderWatchlist() {
  $('#watch-table tbody').innerHTML = state.watchlist.map((w) => `<tr>
    <td><strong>${esc(placeName(w.dest))}</strong> <span class="muted">${esc(w.dest)}</span></td>
    <td>${w.direction === 'back' ? 'Volta' : 'Ida'}</td><td>${esc(CABIN_LABEL[w.cabin] || w.cabin)}</td>
    <td>${w.max_price ? brl(w.max_price) : '—'}</td>
    <td><label class="switch"><input type="checkbox" data-toggle="${w.id}" ${w.enabled ? 'checked' : ''}><span class="slider"></span></label></td>
    <td><button class="icon-btn" data-del="${w.id}" title="Remover">✕</button></td></tr>`).join('');
  $$('[data-toggle]').forEach((el) => el.addEventListener('change', () => editWatch((list) => list.map((w) => (String(w.id) === el.dataset.toggle ? { ...w, enabled: el.checked } : w)), 'monitor: liga/desliga destino')));
  $$('[data-del]').forEach((el) => el.addEventListener('click', () => editWatch((list) => list.filter((w) => String(w.id) !== el.dataset.del), 'monitor: remove destino')));
  const m = state.painel.monitor || {};
  $('#monitor-desc').innerHTML = `O robô do GitHub roda a cada <strong>${m.intervalHours || 6} horas</strong>, consulta ${m.datesPerTick || 1} data(s) por destino em rodízio pelos próximos 150 dias e grava o histórico. Alerta quando o preço fica abaixo da referência (ajuste o limite em Ajustes) ou abaixo do seu teto.${m.at ? ` Última rodada: ${new Date(m.at).toLocaleString('pt-BR')} (${m.scanned} datas).` : ''}${m.error ? `<span class="error-box">${esc(m.error)}</span>` : ''}`;
}

async function editWatch(change, message) {
  try {
    const where = await saveConfig((cfg) => { cfg.watchlist = change(normalizeWatchlist(cfg.watchlist)); return cfg; }, message);
    toast(savedWhere(where));
  } catch (e) { toast(`Não salvou: ${esc(e.message)}`); }
  renderWatchlist();
}

function addWatch({ dest, direction, cabin, max_price }) {
  return editWatch((list) => {
    const id = Math.max(0, ...list.map((w) => Number(w.id) || 0)) + 1;
    return [...list, { id, dest, direction, cabin, horizon_days: 150, max_price: Number(max_price) || null, enabled: true }];
  }, `monitor: vigia ${dest}`).then(() => toast(`${esc(placeName(dest))} adicionado ao monitor. ${savedWhere(gh.canWrite() ? 'repo' : 'local')}`));
}

$('#watch-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const dest = parseDest($('#w-dest').value);
  if (!dest) return toast('Destino não reconhecido. Use a lista ou o código IATA.');
  await addWatch({ dest, direction: $('#w-dir').value, cabin: $('#w-cabin').value, max_price: $('#w-max').value });
  e.target.reset();
});
function renderAlerts() {
  renderFeed();
  $('#alerts-list').innerHTML = state.alertas.length ? state.alertas.map(alertHtml).join('') : '<p class="muted small">Nenhum alerta ainda.</p>';
  bindAlertClicks($('#alerts-list'));
}
$('#mark-read').addEventListener('click', () => { lsSet(LS.seen, Date.now()); renderAlerts(); });

async function runNow() {
  if (state.localSim) return toast('Simulação local: o robô ainda não está configurado. Veja o README.');
  if (!gh.canWrite()) { toast('Para acionar o robô, conecte o GitHub em Ajustes.', () => showTab('settings')); return; }
  try {
    await gh.dispatch('monitor.yml');
    toast(`Robô acionado. Os dados chegam em 2 a 5 minutos. <a href="${gh.actionsUrl()}" target="_blank" rel="noopener">Acompanhar ↗</a>`);
    setTimeout(refresh, 150000);
  } catch (e) { toast(`Não consegui acionar: ${esc(e.message)}`); }
}
$('#run-now').addEventListener('click', runNow);
$('#run-now-2').addEventListener('click', runNow);

// ---------- resgates (cache estilo Seats.aero) ----------
function programCards() {
  const routes = awardRoutes(state.watchlist);
  const now = Date.now();
  return Object.entries(AWARD_PROGRAMS).map(([program, p]) => {
    const rs = routes.filter((r) => r.program === program);
    const items = rs.flatMap((r) => datesFor(r, 120).map((date) => availabilityId(program, r.origin, r.destination, date)));
    const fresh = items.filter((id) => isFresh(state.premios.crawl[id], now)).length;
    const crawled = items.filter((id) => state.premios.crawl[id]?.updatedAt).length;
    const s = programStatus(state.premios, program);
    const out = inOutage(state.premios, program, now);
    const pct = items.length ? Math.round((fresh / items.length) * 100) : 0;
    return { program, p, rs, items, fresh, crawled, s, out, pct, avail: getAvailability(state.premios, { program }).length };
  });
}

function renderAwards() {
  const cards = programCards();
  $('#award-programs').innerHTML = cards.map(({ program, p, rs, items, fresh, crawled, s, out, pct, avail }) => `<div class="card"><h2>${esc(p.name)} <span class="state ${out ? 'outage' : crawled ? 'ok' : 'not_configured'}">${out ? 'em pausa' : crawled ? 'com dados' : 'sem dados'}</span></h2>
      <div class="status-row"><span class="muted">Site</span><span>${esc(p.site)}</span></div>
      <div class="status-row"><span class="muted">Rotas vigiadas</span><span>${rs.length}</span></div>
      <div class="status-row"><span class="muted">Datas com dado fresco (&lt; 3h)</span><span>${fresh} de ${items.length}</span></div>
      <div class="meter"><span style="width:${pct}%"></span></div>
      <div class="status-row"><span class="muted">Datas já consultadas</span><span>${crawled}</span></div>
      <div class="status-row"><span class="muted">Datas com resgate disponível</span><span>${avail}</span></div>
      <div class="status-row"><span class="muted">Última captura</span><span>${s.lastSuccess ? ago(s.lastSuccess) : '—'}</span></div>
      ${out ? `<div class="error-box" style="margin-top:10px">Coletor local pausado até ${hhmm(s.cooldownUntil)}: ${esc(s.lastError || '')}</div>` : ''}
    </div>`).join('');
  const routes = [...new Map(awardRoutes(state.watchlist).map((r) => [`${r.origin}-${r.destination}`, r])).keys()];
  const sel = $('#aw-route');
  const cur = sel.value;
  sel.innerHTML = routes.map((r) => `<option value="${r}">${r.replace('-', ' → ')} · ${esc(placeName(r.split('-')[1] === 'CFB' ? r.split('-')[0] : r.split('-')[1]))}</option>`).join('');
  if (routes.includes(cur)) sel.value = cur;
  renderAwardTable();
}

function renderAwardTable() {
  const route = $('#aw-route').value; if (!route) return;
  const [origin, destination] = route.split('-');
  const programs = Object.keys(AWARD_PROGRAMS).filter((p) => awardRoutes(state.watchlist).some((r) => r.program === p && r.origin === origin && r.destination === destination));
  const dates = datesFor({ origin, destination }, 60);
  const now = Date.now();
  const cell = (program, date) => {
    const id = availabilityId(program, origin, destination, date);
    const a = state.premios.availability[id];
    const c = state.premios.crawl[id];
    const link = `<a class="aw-go" href="${esc(siteSearchUrl(program, { origin, destination, date }))}" target="_blank" rel="noopener" title="Abrir a busca em pontos no site e capturar">${c?.updatedAt ? (isFresh(c, now) ? '↻' : 'atualizar ↗') : 'consultar ↗'}</a>`;
    if (!a) return `<td class="none">${c?.updatedAt ? `<span class="muted small">sem resgate</span><div class="stale">${ago(c.updatedAt)}</div>` : '—'} ${link}</td>`;
    const y = a.cabins.Y, j = a.cabins.J;
    return `<td class="pts">${y ? `${pts(y.points)}${y.taxes != null ? ` <span class="muted small">+ ${brl(y.taxes)}</span>` : ''}` : '<span class="none">—</span>'}${j ? `<div class="muted small">Executiva ${pts(j.points)}</div>` : ''}<div class="stale ${isFresh(c, now) ? '' : 'old'}">${ago(a.updatedAt)}</div> ${link}</td>`;
  };
  $('#aw-table').innerHTML = `<p class="muted small">Menor preço em pontos (econômica) por data. Clique em <strong>consultar</strong> para abrir a busca no site do programa e use o botão "Radar: capturar".</p>
    <div class="table-scroll"><table class="table aw-grid"><thead><tr><th>Data</th>${programs.map((p) => `<th>${esc(programName(p))}</th>`).join('')}</tr></thead><tbody>
    ${dates.map((d) => `<tr><td>${fmtDate(d)}</td>${programs.map((p) => cell(p, d)).join('')}</tr>`).join('')}</tbody></table></div>`;
}
$('#aw-route').addEventListener('change', renderAwardTable);

// Botão nos favoritos: o código está em captura.js; o endereço deste site vai embutido
async function setupBookmarklet() {
  try {
    const src = await (await fetch('captura.js', { cache: 'no-store' })).text();
    const radar = `${location.origin}${location.pathname.replace(/index\.html$/, '')}`;
    const code = `javascript:${encodeURIComponent(`(function(){var RADAR_URL=${JSON.stringify(radar)};${src}\n})();`)}`;
    $('#bookmarklet').href = code;
    $('#bookmarklet-code').value = code;
    $('#bookmarklet').addEventListener('click', (e) => { e.preventDefault(); toast('Arraste este botão para a barra de favoritos. Depois clique nele no site da LATAM, Smiles ou Azul.'); });
  } catch (e) { console.warn('captura.js', e); }
}

// Chegada de uma captura do favorito: #importar=<dados>
async function decodeImport(b64) {
  const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
}

const IATA = /^[A-Z]{3}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
function validCapture(payload) {
  if (!payload || payload.v !== 1 || !AWARD_PROGRAMS[payload.program] || !Array.isArray(payload.captures)) throw new Error('formato desconhecido');
  const at = Math.min(Number(payload.capturedAt) || Date.now(), Date.now());
  return payload.captures.filter((c) => IATA.test(c.origin) && IATA.test(c.destination) && DAY.test(c.date)).slice(0, 60).map((c) => ({
    origin: c.origin, destination: c.destination, date: c.date, at,
    trips: (c.trips || []).slice(0, 200).filter((t) => Number.isFinite(t.points) && t.points > 0 && t.points < 5e6).map((t) => ({
      cabin: ['Y', 'W', 'J', 'F'].includes(t.cabin) ? t.cabin : 'Y',
      flights: (t.flights || []).map(String).filter((f) => /^[A-Z0-9]{2}\d{1,4}$/.test(f)).slice(0, 6),
      carriers: (t.carriers || []).map(String).filter((x) => /^[A-Z0-9]{2}$/.test(x)).slice(0, 6),
      departAt: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(t.departAt) ? t.departAt : null,
      arriveAt: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(t.arriveAt) ? t.arriveAt : null,
      stops: Number.isFinite(t.stops) ? t.stops : null, points: Math.round(t.points),
      taxes: Number.isFinite(t.taxes) ? Math.round(t.taxes * 100) / 100 : null, seats: Number.isFinite(t.seats) ? t.seats : null,
    })),
  }));
}

async function handleImport() {
  const m = location.hash.match(/^#importar=([A-Za-z0-9_-]+)/);
  if (!m) return false;
  history.replaceState(null, '', '#awards');
  const box = $('#import-box');
  try {
    const payload = await decodeImport(m[1]);
    const caps = validCapture(payload);
    const incoming = emptyAwards();
    for (const c of caps) saveResult(incoming, { program: payload.program, origin: c.origin, destination: c.destination, date: c.date, trips: c.trips, source: 'favoritos', at: c.at });
    const nTrips = caps.reduce((s, c) => s + c.trips.length, 0);
    box.innerHTML = `<div class="card import-card"><h2>Captura recebida: ${esc(programName(payload.program))}</h2>
      <p>${caps.map((c) => `${c.origin} → ${c.destination} em ${fmtDate(c.date)}: <strong>${c.trips.length ? `${c.trips.length} opções, a partir de ${pts(Math.min(...c.trips.map((t) => t.points)))} pontos` : 'sem resgate'}</strong>`).join('<br>')}</p>
      <div class="row-gap"><button id="imp-save" class="btn primary" ${caps.length ? '' : 'disabled'}>Salvar no Radar</button><button id="imp-cancel" class="btn ghost small">Descartar</button><span id="imp-status" class="small"></span></div></div>`;
    $('#imp-cancel').addEventListener('click', () => (box.innerHTML = ''));
    $('#imp-save').addEventListener('click', async () => {
      $('#imp-save').disabled = true;
      $('#imp-status').textContent = 'salvando…';
      try {
        if (gh.canWrite()) {
          const next = await gh.updateRepoJson('data/premios.json', (cur) => mergeAwards(cur?.availability ? cur : emptyAwards(), incoming), `resgates: ${payload.program} (${nTrips} opções)`, emptyAwards());
          state.premios = mergeAwards(next, lsGet(LS.pending, emptyAwards()));
          $('#imp-status').textContent = 'Salvo no repositório. As próximas buscas e o monitor já usam estes pontos.';
        } else {
          const pending = mergeAwards(lsGet(LS.pending, emptyAwards()), incoming);
          lsSet(LS.pending, pending);
          state.premios = mergeAwards(state.premios, incoming);
          $('#imp-status').textContent = 'Salvo neste navegador. Conecte o GitHub em Ajustes para o robô usar também.';
        }
        renderAwards();
      } catch (e) { $('#imp-status').textContent = `Erro: ${e.message}`; $('#imp-save').disabled = false; }
    });
  } catch (e) {
    box.innerHTML = `<div class="error-box">Não consegui ler a captura: ${esc(e.message)}</div>`;
  }
  return true;
}

// Capturas que ficaram só no navegador sobem quando o GitHub é conectado
async function flushPending() {
  const pending = lsGet(LS.pending, null);
  if (!pending || !gh.canWrite() || !Object.keys(pending.crawl || {}).length) return;
  try {
    await gh.updateRepoJson('data/premios.json', (cur) => mergeAwards(cur?.availability ? cur : emptyAwards(), pending), 'resgates: capturas guardadas no navegador', emptyAwards());
    localStorage.removeItem(LS.pending);
  } catch (e) { console.warn('flushPending', e); }
}

// ---------- ajustes ----------
function renderSettings() {
  const s = state.settings;
  const c = gh.ghConfig();
  $('#gh-owner').value = c.owner; $('#gh-repo').value = c.repo; $('#gh-token').value = c.token ? '••••••••' : '';
  $('#gh-status').innerHTML = c.token ? '<span class="ok">token salvo neste navegador</span>' : '<span class="muted">sem token: só leitura</span>';
  $('#milheiro-fields').innerHTML = Object.entries(PROGRAMS).map(([k, p]) => `<label>${esc(p.name)} (R$/milheiro)<input type="number" min="1" step="0.5" data-mil="${k}" value="${s.milheiro[k] ?? 25}"></label>`).join('');
  $('#s-pref').innerHTML = Object.entries(PROGRAMS).map(([k, p]) => `<option value="${k}" ${s.preferredProgram === k ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  $('#s-alert').value = Math.round(s.alertMinPct * 100); $('#s-alert-v').textContent = `${$('#s-alert').value}%`;
  $('#s-deplane').value = s.deplaneMin; $('#s-dom').value = s.bufferDomMin; $('#s-intl').value = s.bufferIntlMin; $('#s-maxlay').value = s.maxLayoverHours;
  const p = state.painel; const m = p.monitor || {}; const n = p.notifications || {};
  $('#provider-info').innerHTML = [
    ['Preços em dinheiro', p.local ? 'Simulação no navegador (robô ainda sem dados)' : p.demo ? 'Simulação (falta o segredo SERPAPI_KEY)' : esc(p.provider)],
    ['Resgates em pontos', 'Cache alimentado pelo botão nos favoritos (aba Resgates)'],
    ['Consultas SerpApi', p.local ? '—' : p.usage?.monthMax
      ? `${p.usage.month ?? 0} de ${p.usage.monthMax} no mês · ${p.usage.calls ?? 0} hoje (monitor: até ${p.usage.monitorToday ?? '—'}/dia)`
      : `${p.usage?.calls ?? 0} de ${p.usage?.max ?? '—'} hoje`],
    ['Monitor', `a cada ${m.intervalHours || 6} h · ${m.datesPerTick || 1} data(s) por destino · ${m.watching ?? '—'} destinos em rodízio`],
    ['Telegram', n.telegram ? 'configurado' : 'não configurado (segredos TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID)'],
    ['Webhook', n.webhook ? 'configurado' : 'não configurado (segredo WEBHOOK_URL)'],
    ['Voo CFB↔GRU', `dias: ${CONFIG.cfbWeekdays.map((d) => WD[d]).join(', ')} · ida ${CFB_LEG.outDep}→${CFB_LEG.outArr} · volta ${CFB_LEG.backDep}→${CFB_LEG.backArr}`],
  ].map(([k, v]) => `<div class="status-row"><span class="muted">${k}</span><span>${v}</span></div>`).join('')
    + (p.sourceErrors?.length ? `<div class="error-box" style="margin-top:10px">${p.sourceErrors.map((e) => esc(e.message)).join('<br>')}</div>` : '')
    + (n.errors?.length ? `<div class="error-box" style="margin-top:10px">Falha ao notificar: ${n.errors.map(esc).join('; ')}</div>` : '');
}
$('#s-alert').addEventListener('input', (e) => ($('#s-alert-v').textContent = `${e.target.value}%`));
$('#settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const num = (sel) => Math.max(0, Number($(sel).value) || 0);
  const patch = {
    milheiro: Object.fromEntries($$('[data-mil]').map((i) => [i.dataset.mil, Number(i.value)]).filter(([, v]) => v > 0)),
    preferredProgram: $('#s-pref').value, alertMinPct: Number($('#s-alert').value) / 100,
    deplaneMin: num('#s-deplane'), bufferDomMin: num('#s-dom'), bufferIntlMin: num('#s-intl'), maxLayoverHours: Math.max(1, num('#s-maxlay')),
  };
  try {
    const where = await saveConfig((cfg) => { cfg.settings = { ...(cfg.settings || {}), ...patch }; return cfg; }, 'ajustes atualizados');
    $('#settings-saved').textContent = savedWhere(where);
  } catch (err) { $('#settings-saved').textContent = `Erro: ${err.message}`; }
  setTimeout(() => ($('#settings-saved').textContent = ''), 6000);
});

$('#gh-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const token = $('#gh-token').value.trim();
  gh.saveGhConfig({ owner: $('#gh-owner').value.trim(), repo: $('#gh-repo').value.trim(), ...(token && !token.startsWith('•') ? { token } : {}) });
  $('#gh-status').textContent = 'testando…';
  try {
    const r = await gh.checkAccess();
    $('#gh-status').innerHTML = r.push ? `<span class="ok">Conectado a ${esc(r.name)} com permissão de escrita.</span>` : `<span class="risk-apertada">Conectado a ${esc(r.name)}, mas o token não pode gravar.</span>`;
    if (r.push) { localStorage.removeItem(LS.local); await flushPending(); await refresh(); }
  } catch (err) { $('#gh-status').innerHTML = `<span class="risk-apertada">${esc(err.message === 'not_found' ? 'Repositório não encontrado (confira dono e nome, e se o token tem acesso a ele).' : err.message)}</span>`; }
});
$('#gh-forget').addEventListener('click', () => { gh.saveGhConfig({ token: '' }); renderSettings(); toast('Token apagado deste navegador.'); });

// ---------- atualização periódica ----------
async function refresh() {
  const before = state.alertas[0]?.created_at || 0;
  await loadAll();
  state.historico = state.localSim ? state.historico : null;
  renderStatus();
  renderFeed();
  const tab = $$('.tabs button').find((b) => b.getAttribute('aria-selected') === 'true')?.dataset.tab;
  if (tab && tab !== 'search') showTab(tab, true);
  const fresh = state.alertas.filter((a) => a.created_at > before && before);
  if (fresh.length) {
    const a = fresh[0];
    toast(`🔥 <strong>${esc(a.title)}</strong><br>${esc(a.payload.label)} · ${brl(a.cash)} em ${fmtDate(a.travel_date)}`, () => openSearch(a.payload.dest, a.travel_date, a.payload.direction));
    if (window.Notification?.permission === 'granted' && document.hidden) new Notification(a.title, { body: `${a.payload.label} · ${brl(a.cash)} · ${fmtDate(a.travel_date)}` });
  }
}

// ---------- início ----------
(async function init() {
  $('#dest-list').innerHTML = meta.destinations.map((d) => `<option value="${esc(d.city)} (${d.code})">${esc(d.country)}</option>`).join('');
  const cabins = Object.entries(CABIN_LABEL).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  $('#f-cabin').innerHTML = cabins; $('#w-cabin').innerHTML = cabins;
  const d = new Date(Date.now() + 45 * 86400000); $('#f-date').value = d.toISOString().slice(0, 10);
  setupBookmarklet();
  await loadAll();
  syncDisplayToggle();
  renderStatus();
  const days = CONFIG.cfbWeekdays.map((x) => ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][x]).join(', ');
  $('#schedule-note').innerHTML = `✈ O voo LATAM Cabo Frio ⇄ Guarulhos opera <strong>${days}</strong> (CFB ${CFB_LEG.outDep} → GRU ${CFB_LEG.outArr}; GRU ${CFB_LEG.backDep} → CFB ${CFB_LEG.backArr}). Na ida, só esses dias entram; a 2ª perna pode sair de GRU, CGH ou VCP, no mesmo dia ou no dia seguinte.`;
  renderRegionFilter();
  renderFeed();
  const imported = await handleImport();
  // Links do Telegram: #search?dest=LIS&date=2027-02-10&dir=out
  const hm = location.hash.match(/^#search\?(.*)$/);
  if (hm) {
    const q = new URLSearchParams(hm[1]);
    if (/^[A-Z]{3}$/.test(q.get('dest') || '') && DAY.test(q.get('date') || '')) openSearch(q.get('dest'), q.get('date'), q.get('dir') === 'back' ? 'back' : 'out');
  } else {
    const tab = imported ? 'awards' : location.hash.slice(1);
    showTab(['deals', 'search', 'awards', 'monitor', 'settings'].includes(tab) ? tab : 'deals');
  }
  flushPending();
  setInterval(() => { if (!document.hidden && !state.localSim) refresh(); }, 5 * 60000);
  if ('Notification' in window && Notification.permission === 'default') document.addEventListener('click', () => Notification.requestPermission(), { once: true });
})();
