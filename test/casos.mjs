// Casos de teste do motor. Rodam no Node (npm test) e no navegador (test/index.html).
import { connectionInfo, composeItineraries } from '../lib/itinerary.js';
import { payOptions, bestPayment } from '../lib/points.js';
import { scoreDeal, baseline, history } from '../lib/deals.js';
import { mapSerpApi } from '../lib/providers/serpapi.js';
import { finalizeLeg } from '../lib/util.js';
import { DEFAULT_SETTINGS } from '../lib/config.js';
import { emptyAwards, saveResult, markFailure, inOutage, summarizeCabins, attachFromCache, mergeAwards, nextItems, awardRoutes } from '../lib/awards.js';
import { createFlightSource, BudgetExceeded } from '../lib/source.js';
import { demoProvider } from '../lib/providers/demo.js';
import { searchTrip, searchDay } from '../lib/search.js';
import { runMonitor, board, maybeAlert, candidateDates } from '../lib/monitor.js';
import { addDays } from '../lib/time.js';
import { today } from '../lib/config.js';

const eq = (a, b, msg = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg} esperado ${JSON.stringify(b)}, veio ${JSON.stringify(a)}`); };
const ok = (v, msg = 'falhou') => { if (!v) throw new Error(msg); };

const S = DEFAULT_SETTINGS;
const leg = (o, d, dep, arr, carrier, cash, awards = [], flightNo = '1') => finalizeLeg({
  provider: 't', origin: o, destination: d, departAt: dep, arriveAt: arr, durationMin: 100,
  segments: [{ carrier, flightNo, origin: o, destination: d, departAt: dep, arriveAt: arr }], cash, awards, typical: null,
});
const cfb = leg('CFB', 'GRU', '2027-02-18T19:40', '2027-02-18T21:00', 'LA', 450);
const future = addDays(today(), 40);

export const casos = [
  ['autoconexão internacional no mesmo aeroporto exige desembarque + antecedência', () => {
    const tight = leg('GRU', 'LIS', '2027-02-18T23:30', '2027-02-19T13:00', 'TP', 3000);
    const good = leg('GRU', 'LIS', '2027-02-19T00:10', '2027-02-19T13:40', 'TP', 3000);
    ok(connectionInfo(cfb, tight, S).slack < 0);
    ok(connectionInfo(cfb, good, S).slack >= 0);
    eq(composeItineraries([cfb], [tight, good], S).length, 1);
  }],
  ['troca de aeroporto soma o deslocamento terrestre', () => {
    const c = connectionInfo(cfb, leg('VCP', 'NAT', '2027-02-19T07:00', '2027-02-19T10:30', 'AD', 500), S);
    eq(c.ground, 110); eq(c.required, 30 + 110 + 90); ok(c.overnight); ok(c.changeAirport);
  }],
  ['sem misturar companhias, só sobra LATAM na 2ª perna', () => {
    const a = leg('GRU', 'NAT', '2027-02-19T08:00', '2027-02-19T11:20', 'G3', 400);
    const b = leg('GRU', 'NAT', '2027-02-19T09:00', '2027-02-19T12:20', 'LA', 420);
    eq(composeItineraries([cfb], [a, b], S, { mix: false }).length, 1);
    eq(composeItineraries([cfb], [a, b], S, { mix: true }).length, 2);
  }],
  ['pagamento escolhe pontos só quando compensa pelo valor do milheiro', () => {
    const l = leg('GRU', 'LIS', '2027-02-19T20:00', '2027-02-20T10:00', 'TP', 3000, [{ program: 'tap', points: 40000, taxes: 300 }]);
    const opts = payOptions(l, S);
    eq(opts[0].kind, 'award'); eq(opts[0].effective, 1500); eq(opts[0].verdict, 'excelente');
    const pay = bestPayment([cfb, l], S);
    eq(pay.cashPart, 450); eq(pay.pointsParts.map((p) => p.points), [40000]);
  }],
  ['classificação de oportunidade', () => {
    eq(scoreDeal(600, { value: 1000, n: 0 }).level, 'imperdivel');
    eq(scoreDeal(760, { value: 1000, n: 0 }).level, 'otima');
    eq(scoreDeal(870, { value: 1000, n: 0 }).level, 'boa');
    eq(scoreDeal(1000, { value: 1000, n: 0 }).level, 'normal');
    eq(scoreDeal(1200, { value: 1000, n: 0 }).level, 'cara');
    ok(scoreDeal(500, { value: 1000, n: 6, min: 600 }).recordLow);
  }],
  ['referência usa o histórico quando há amostras suficientes', () => {
    const now = Date.now();
    const obs = Array.from({ length: 12 }, (_, i) => ({ route: 'CFB-LIS', travelDate: '2027-02-18', observedAt: now - i * 86400000 - 1000, cash: 3000 + (i % 3) * 100 }));
    const b = baseline(obs, 'CFB-LIS', { travelDate: '2027-02-18', prior: 9999, now });
    eq(b.n, 12); ok(b.value >= 3000 && b.value <= 3200); eq(b.source, 'histórico do monitor');
    eq(history(obs, 'CFB-LIS', 30, now).length, 12);
  }],
  ['mapeamento SerpApi (Google Flights)', () => {
    const json = {
      price_insights: { typical_price_range: [2500, 3500], price_level: 'low' },
      best_flights: [{ price: 2300, total_duration: 600, flights: [{ departure_airport: { id: 'GRU', time: '2027-02-19 21:05' }, arrival_airport: { id: 'LIS', time: '2027-02-20 10:05' }, duration: 600, airline: 'TAP Air Portugal', flight_number: 'TP 82' }] }],
    };
    const [l] = mapSerpApi(json, { origin: 'GRU', destination: 'LIS', date: '2027-02-19' });
    eq(l.cash, 2300); eq(l.departAt, '2027-02-19T21:05'); eq(l.carriers, ['TP']); eq(l.typical, [2500, 3500]);
  }],
  ['cache de resgates: bloqueio pausa o programa; sucesso zera', () => {
    const d = emptyAwards();
    const item = { program: 'smiles', origin: 'GRU', destination: 'LIS', date: future };
    eq(markFailure(d, item, 'timeout'), 0);
    eq(markFailure(d, { ...item, date: addDays(future, 1) }, 'timeout'), 0);
    eq(markFailure(d, { ...item, date: addDays(future, 2) }, 'timeout'), 15);
    ok(inOutage(d, 'smiles'));
    const d2 = emptyAwards();
    eq(markFailure(d2, item, '403', { blocked: true }) > 0, true);
    saveResult(d2, { ...item, trips: [{ cabin: 'Y', points: 50000, flights: ['TP82'], carriers: ['TP'] }], source: 't' });
    ok(!inOutage(d2, 'smiles'));
  }],
  ['resumo por cabine guarda menor (saver) e maior (raw) preço', () => {
    const t = { cabin: 'Y', flights: ['LA3401'], carriers: ['LA'], stops: 0, points: 9000, taxes: 40 };
    const s = summarizeCabins([t, { ...t, points: 15000, taxes: 45 }, { ...t, cabin: 'J', points: 30000 }]);
    eq(s.Y.points, 9000); eq(s.Y.pointsRaw, 15000); eq(s.Y.taxes, 40); eq(s.J.points, 30000);
  }],
  ['pontos do cache entram no voo certo pelo número do voo', () => {
    const d = emptyAwards();
    const item = { program: 'latampass', origin: 'CFB', destination: 'GRU', date: future };
    saveResult(d, { ...item, trips: [{ cabin: 'Y', flights: ['LA3401'], carriers: ['LA'], points: 9000, taxes: 40 }, { cabin: 'Y', flights: ['LA3999'], carriers: ['LA'], points: 20000, taxes: 40 }], source: 'favoritos' });
    const l = leg('CFB', 'GRU', `${future}T19:40`, `${future}T21:00`, 'LA', 500, [], '3999');
    attachFromCache(d, [l], item);
    eq(l.awards[0].points, 20000); eq(l.awards[0].source, 'favoritos');
  }],
  ['juntar capturas: a mais recente vence e "sem resgate" apaga a disponibilidade', () => {
    const item = { program: 'azul', origin: 'VCP', destination: 'LIS', date: future };
    const a = emptyAwards();
    saveResult(a, { ...item, trips: [{ cabin: 'Y', points: 80000 }], source: 'x', at: 1000 });
    const b = emptyAwards();
    saveResult(b, { ...item, trips: [], source: 'x', at: 2000 });
    const m = mergeAwards(a, b);
    eq(Object.keys(m.availability).length, 0);
    eq(Object.keys(m.crawl).length, 1);
    const c = emptyAwards();
    saveResult(c, { ...item, trips: [{ cabin: 'Y', points: 70000 }], source: 'x', at: 3000 });
    eq(mergeAwards(m, c).availability[`azul:VCP-LIS:${future}`].cabins.Y.points, 70000);
  }],
  ['fila de coleta: nunca coletados primeiro, frescos ficam de fora', () => {
    const routes = awardRoutes([{ dest: 'LIS', direction: 'out', enabled: true }]);
    ok(routes.some((r) => r.program === 'azul' && r.origin === 'VCP'));
    const d = emptyAwards();
    const first = nextItems(d, routes, 'latampass', 3);
    eq(first.length, 3);
    saveResult(d, { ...first[0], trips: [], source: 't' });
    ok(!nextItems(d, routes, 'latampass', 3).some((i) => i.date === first[0].date && i.origin === first[0].origin && i.destination === first[0].destination));
  }],
  ['busca simulada monta combinações e calendário', async () => {
    const source = createFlightSource(demoProvider, { state: { cache: {} } });
    let date = addDays(today(), 30);
    while (![0, 1, 4, 5].includes(new Date(`${date}T12:00Z`).getUTCDay())) date = addDays(date, 1);
    const r = await searchTrip(source, { observations: [], settings: S }, { dest: 'LIS', date, flex: 0 });
    ok(r.total > 0, 'sem combinações'); eq(r.calendar.length, 1); ok(r.itineraries.every((it) => it.deal));
  }],
  ['monitor grava histórico, painel e não repete alerta', async () => {
    const db = { watchlist: [{ id: 1, dest: 'NAT', direction: 'out', cabin: 'economy', horizon_days: 60, enabled: true }], settings: S, observations: [], recent: [], alerts: [], state: { cache: {}, usage: null } };
    const source = createFlightSource(demoProvider, { state: db.state });
    const r = await runMonitor(source, db, { demo: true });
    eq(r.error, null); ok(db.observations.length >= 1); eq(board(db.recent).length, 1);
    const sum = { ...board(db.recent)[0], deal: { pct: 0.4, level: 'imperdivel', reference: 9999 } };
    ok(maybeAlert(db, db.watchlist[0], sum)); ok(!maybeAlert(db, db.watchlist[0], sum), 'alerta repetido');
  }],
  ['São Paulo como destino: só o trecho de Cabo Frio, sem conexão, nos dias do voo', async () => {
    const source = createFlightSource(demoProvider, { state: { cache: {} } });
    let date = addDays(today(), 20);
    while (![0, 1, 4, 5].includes(new Date(`${date}T12:00Z`).getUTCDay())) date = addDays(date, 1);
    for (const direction of ['out', 'back']) {
      const r = await searchDay(source, S, { dest: 'GRU', date, direction });
      ok(r.itineraries.length > 0, `sem voo (${direction})`);
      ok(r.itineraries.every((it) => it.type === 'direct' && it.legs.length === 1), 'deveria ser voo direto');
      const l = r.itineraries[0].legs[0];
      eq([l.origin, l.destination], direction === 'out' ? ['CFB', 'GRU'] : ['GRU', 'CFB']);
    }
    const back = candidateDates({ dest: 'GRU', direction: 'back', horizon_days: 14 });
    ok(back.length && back.every((d) => [0, 1, 4, 5].includes(new Date(`${d}T12:00Z`).getUTCDay())), 'volta de SP fora dos dias do voo');
  }],
  ['cota mensal: monitor gasta só a fatia do dia, em rodízio, e o teto do mês bloqueia', async () => {
    const d = today(); const [y, mo, dd] = d.split('-').map(Number);
    const daysLeft = new Date(Date.UTC(y, mo, 0)).getUTCDate() - dd + 1;
    let n = 0;
    const fake = { name: 'fake', paid: true, label: 'fake', search: async () => { n++; return []; } };
    const W = (id, dest) => ({ id, dest, direction: 'out', cabin: 'economy', horizon_days: 60, enabled: true });
    // sobram 2 consultas por dia no mês -> fatia do monitor hoje = 1
    const db = { watchlist: [W(1, 'NAT'), W(2, 'SSA'), W(3, 'FOR')], settings: S, observations: [], recent: [], alerts: [],
      state: { cache: {}, usage: { day: d, calls: 0, month: d.slice(0, 7), monthCalls: 240 - daysLeft * 2 } } };
    const source = createFlightSource(fake, { state: db.state });
    const r1 = await runMonitor(source, db);
    eq(r1.error, null); ok(n >= 1, 'não consultou'); eq(db.state.watchCursor, 1, 'rodízio');
    eq(db.state.usage.monthCalls, 240 - daysLeft * 2 + n, 'contagem do mês');
    const r2 = await runMonitor(source, db);
    ok(/Cota de hoje/.test(r2.error || ''), `esperava pausa, veio ${r2.error}`);
    const antes = n;
    const r3 = await runMonitor(source, db, { full: true });
    eq(r3.error, null, 'varredura completa'); ok(n > antes, 'varredura completa não consultou'); eq(db.state.watchCursor, 1, 'deu a volta completa');
    const cheio = createFlightSource(fake, { state: { cache: {}, usage: { day: d, calls: 0, month: d.slice(0, 7), monthCalls: 240 } } });
    let barrou = false;
    try { await cheio.search({ origin: 'CFB', destination: 'GRU', date: addDays(d, 10) }); } catch (e) { barrou = e instanceof BudgetExceeded; }
    ok(barrou, 'teto mensal não barrou');
  }],
  ['leitor LATAM: formato real do BFF air-offers (resgate)', async () => {
    const { parseLatam } = await leitores();
    const brand = (id, cabin, label, pts, tax, seats) => ({ id, cabin: { id: cabin, label }, price: { currency: 'LOYALTY_POINTS', amount: pts }, taxes: { currency: 'BRL', amount: tax }, seatsRemaining: { count: seats } });
    const json = { content: [{
      summary: {
        stopOvers: 0, duration: 610, flightCode: 'LA8146',
        origin: { departure: '2027-02-11T17:50:00', iataCode: 'GRU' }, destination: { arrival: '2027-02-12T07:00:00', iataCode: 'LIS' },
        brands: [brand('SL', 'Y', 'Economy', 150242, 68.61, 9), brand('SE', 'Y', 'Economy', 180000, 68.61, 9), brand('RA', 'J', 'Business', 420000, 120.5, 2)],
      },
      itinerary: [{ flight: { flightNumber: 8146, airlineCode: 'LA', operatingAirlineCode: 'LA' }, origin: 'GRU', destination: 'LIS', departure: '2027-02-11T17:50:00', arrival: '2027-02-12T07:00:00' }],
    }] };
    const [c] = parseLatam(json, 'https://www.latamairlines.com/bff/air-offers/v2/offers/search/redemption?origin=GRU&destination=LIS&outFrom=2027-02-11&cabinType=Economy&redemption=true');
    eq([c.origin, c.destination, c.date], ['GRU', 'LIS', '2027-02-11']);
    eq(c.trips.length, 3);
    eq(c.trips[0], { cabin: 'Y', flights: ['LA8146'], carriers: ['LA'], departAt: '2027-02-11T17:50', arriveAt: '2027-02-12T07:00', stops: 0, points: 150242, taxes: 68.61, seats: 9 });
    eq(c.trips[2].cabin, 'J');
  }],
  ['leitor Azul: formato real da disponibilidade em pontos (só pontos, não pontos + dinheiro)', async () => {
    const { parseAzul } = await leitores();
    const pax = (points, money, level) => ({ paxType: 'ADT', currencyCode: 'BRL', points, totalAmount: money, money, amountLevel: level, taxesAndFees: 35.75, conveniencyFee: 39.9, originalPoints: points, discountPoints: { amount: 1300 } });
    const id = (n, from, to, std, sta) => ({ operatedBy: 'AD', carrierCode: 'AD', flightNumber: n, departureStation: from, arrivalStation: to, std, sta });
    const json = { trips: [{
      departureStation: 'GRU', arrivalStation: 'NAT', std: '2026-12-31T00:00:00', currencyCode: 'BRL',
      journeys: [{
        identifier: { ...id('4232', 'GRU', 'NAT', '2026-12-31T05:00:00', '2026-12-31T12:30:00'), connections: { count: 1 }, stops: { count: 0 } },
        status: { available: true },
        segments: [
          { identifier: id('4232', 'GRU', 'REC', '2026-12-31T05:00:00', '2026-12-31T08:00:00'), legs: [{ legInfo: { remainingSeats: 19 } }] },
          { identifier: id('2988', 'REC', 'NAT', '2026-12-31T11:25:00', '2026-12-31T12:30:00'), legs: [{ legInfo: { remainingSeats: 12 } }] },
        ],
        fares: [{ productClass: { code: 'F+', category: 'Regular', name: 'Azul' }, status: { available: true },
          paxFares: [pax(128700, 75.65, 1), pax(64350, 881.65, 5), pax(12870, 1320.65, 2)] }],
      }],
    }] };
    const [c] = parseAzul(json);
    eq([c.origin, c.destination, c.date], ['GRU', 'NAT', '2026-12-31']);
    eq(c.trips, [{ cabin: 'Y', flights: ['AD4232', 'AD2988'], carriers: ['AD'], departAt: '2026-12-31T05:00', arriveAt: '2026-12-31T12:30', stops: 1, points: 128700, taxes: 75.65, seats: 12 }]);
    eq(parseAzul({ data: json }).length, 1, 'aceita também {data:{trips}}');
  }],
  ['leitor Smiles: formato real da busca (preço só em milhas, sem clube nem dinheiro)', async () => {
    const { parseSmiles } = await leitores();
    const ap = (code) => ({ code, name: code });
    const g3 = { code: 'G3', name: 'GOL (G3)' };
    const fare = (type, miles, money) => ({ baseMiles: 211000, g3: { costTax: '99.34', productClass: 'LI' }, money, miles, type });
    const json = { requestedFlightSegmentList: [{ type: 'SEGMENT_1', flightList: [{
      cabin: 'ECONOMIC', stops: 1, airline: g3,
      departure: { date: '2027-02-12T05:05:00', airport: ap('GRU') }, arrival: { date: '2027-02-12T21:45:00', airport: ap('LIS') },
      legList: [
        { flightNumber: '1562', marketingAirline: g3, operationAirline: g3, departure: { date: '2027-02-12T05:05:00', airport: ap('GRU') }, arrival: { date: '2027-02-12T06:10:00', airport: ap('GIG') } },
        { flightNumber: '7020', marketingAirline: g3, operationAirline: g3, departure: { date: '2027-02-12T09:05:00', airport: ap('GIG') }, arrival: { date: '2027-02-12T21:45:00', airport: ap('LIS') } },
      ],
      fareList: [fare('SMILES', 211000, 0), fare('SMILES_CLUB', 200500, 0), fare('SMILES_MONEY_CLUB', 134340, 1238), fare('MONEY', 0, 2821.51)],
    }] }] };
    const [c] = parseSmiles(json, 'https://api-air-flightsearch-blue.smiles.com.br/v1/airlines/search?cabin=ALL&originAirportCode=GRU&destinationAirportCode=LIS&departureDate=2027-02-12');
    eq([c.origin, c.destination, c.date], ['GRU', 'LIS', '2027-02-12']);
    eq(c.trips, [{ cabin: 'Y', flights: ['G31562', 'G37020'], carriers: ['G3'], departAt: '2027-02-12T05:05', arriveAt: '2027-02-12T21:45', stops: 1, points: 211000, taxes: 99.34, seats: null }]);
  }],
];

// Os leitores do favorito (captura.js) rodam no site da companhia; aqui carregamos o mesmo arquivo em modo de teste.
let _leitores;
async function leitores() {
  if (_leitores) return _leitores;
  const url = new URL('../captura.js', import.meta.url);
  const src = typeof window === 'undefined'
    ? (await import('node:fs')).readFileSync(url, 'utf8')
    : await (await fetch(url)).text();
  _leitores = new Function('RADAR_URL', 'RADAR_TEST', src)('', true);
  return _leitores;
}
