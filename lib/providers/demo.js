// MODO DEMONSTRAÇÃO — gera voos e preços SIMULADOS, determinísticos e plausíveis,
// para o app funcionar sem chave de API. Nada aqui é preço real. A interface
// exibe a faixa "SIMULADO" em todas as telas quando este provedor está ativo.
import { DEST_BY_CODE, SP_HUBS, CFB_LEG, CABIN_MULT, isBrazil } from '../airports.js';
import { CONFIG } from '../config.js';
import { addMinutes, addDays, weekday, toMs } from '../time.js';
import { rng, between, hash, googleFlightsUrl, finalizeLeg } from '../util.js';

const PROGRAM_PARTNERS = {
  latampass: ['LA', 'DL'],
  smiles: ['G3', 'AF', 'KL', 'AR', 'TK', 'EK', 'CM', 'AV', 'ET', 'AM'],
  azul: ['AD', 'TP', 'UA'],
  tap: ['TP', 'LH', 'LX', 'TK', 'AC', 'ET', 'CM', 'AV'],
};
// R$ por ponto típicos do "preço dinâmico" de cada programa (simulação)
const PROGRAM_RATE = { latampass: [0.022, 0.032], smiles: [0.013, 0.024], azul: [0.012, 0.022], tap: [0.022, 0.04] };
const VIA = { NRT: ['DXB', 'DOH', 'IST'], FEN: ['REC'], CUN: ['PTY', 'MEX', 'LIM'], PUJ: ['PTY'] };
const VIA_CARRIER_HUB = { EK: 'DXB', QR: 'DOH', TK: 'IST', CM: 'PTY', AM: 'MEX', LA: 'LIM', G3: 'REC', AD: 'REC' };

function seasonFactor(date) {
  const m = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  if ((m === 12 && day >= 15) || m === 1) return 1.18;
  if (m === 7) return 1.15;
  if (m === 2) return 1.06;
  return 1;
}

function advanceFactor(date, asOf) {
  const days = (toMs(date) - asOf) / 86400000;
  if (days < 7) return 1.45;
  if (days < 14) return 1.25;
  if (days < 30) return 1.08;
  if (days < 120) return 0.95;
  return 1;
}

// O preço "anda" em janelas de 3h e, de vez em quando, aparece uma promoção relâmpago.
function marketFactor(key, asOf) {
  const w3 = Math.floor(asOf / (3 * 3600e3));
  const noise = between(rng(`${key}|n|${w3}`), 0.9, 1.1);
  const w12 = Math.floor(asOf / (12 * 3600e3));
  const r = rng(`${key}|flash|${w12}`);
  const flash = r() < 0.03 ? between(r, 0.52, 0.74) : 1;
  return noise * flash;
}

function price(base, key, date, asOf, cabin) {
  const r = rng(`${key}|carrier`);
  const carrierF = between(r, 0.9, 1.15);
  const wd = [1.05, 0.97, 0.94, 0.95, 1.04, 1.08, 1][weekday(date)];
  return Math.round(base * (CABIN_MULT[cabin] || 1) * carrierF * wd * seasonFactor(date) * advanceFactor(date, asOf) * marketFactor(key, asOf));
}

function awardsFor(carriers, cash, key, asOf, intl) {
  const out = [];
  const w12 = Math.floor(asOf / (12 * 3600e3));
  for (const [program, partners] of Object.entries(PROGRAM_PARTNERS)) {
    if (!carriers.every((c) => partners.includes(c) || (program === 'smiles' && c === 'G3'))) continue;
    const r = rng(`${key}|award|${program}|${w12}`);
    if (r() > 0.72) continue; // sem disponibilidade
    const [lo, hi] = PROGRAM_RATE[program];
    let rate = between(r, lo, hi);
    if (r() < 0.1) rate *= 1.6; // promoção de resgate
    const taxes = Math.round(intl ? between(r, 180, 620) : between(r, 32, 62));
    const points = Math.max(3000, Math.round((cash - taxes * 0.6) / rate / 500) * 500);
    out.push({ program, points, taxes, source: 'demo' });
  }
  return out;
}

// Horários de partida plausíveis por tipo de rota
function departureTimes(hub, dest, carrier) {
  const r = rng(`${hub}-${dest}-${carrier}|times`);
  const region = dest.region;
  const pick = (lo, hi) => Math.round(between(r, lo, hi) / 5) * 5; // minutos do dia
  let slots;
  if (region === 'nacional') slots = [pick(360, 600), pick(700, 1000), pick(1050, 1330)];
  else if (region === 'europa' || region === 'oriente-medio' || region === 'africa' || region === 'asia') slots = [pick(960, 1430)];
  else if (region === 'america-norte' || region === 'caribe') slots = [pick(1260, 1435), ...(r() < 0.4 ? [pick(540, 720)] : [])];
  else slots = [pick(400, 700), pick(900, 1200)];
  if (hub === 'CGH') slots = slots.map((m) => Math.min(Math.max(m, 365), 1365)); // CGH fecha à noite
  return slots;
}
const hhmm = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

function flightNo(carrier, a, b, i) {
  return String(100 + (hash(`${carrier}${a}${b}${i}`) % 8800));
}

function buildLeg({ origin, destination, date, depMin, carrier, dest, outbound, cabin, asOf, hub, idx }) {
  const tzMin = (dest.tz || 0) * 60 * (outbound ? 1 : -1);
  const departAt = `${date}T${hhmm(depMin)}`;
  const segments = [];
  let durationMin;
  if (dest.stops) {
    const via = VIA_CARRIER_HUB[carrier] && (VIA[dest.code] || []).includes(VIA_CARRIER_HUB[carrier])
      ? VIA_CARRIER_HUB[carrier] : (VIA[dest.code] || ['PTY'])[0];
    const r = rng(`${origin}${destination}${carrier}${date}|lay`);
    const l1 = Math.round(dest.dur * 0.55);
    const l2 = dest.dur - l1;
    const lay = Math.round(between(r, 90, 240) / 5) * 5;
    const viaTz = Math.round(tzMin * 0.5 / 60) * 60;
    const a1 = addMinutes(departAt, l1 + viaTz);
    const d2 = addMinutes(a1, lay);
    segments.push({ carrier, flightNo: flightNo(carrier, origin, via, idx), origin, destination: via, departAt, arriveAt: a1 });
    segments.push({ carrier, flightNo: flightNo(carrier, via, destination, idx), origin: via, destination, departAt: d2, arriveAt: addMinutes(d2, l2 + (tzMin - viaTz)) });
    durationMin = dest.dur + lay;
  } else {
    const r = rng(`${origin}${destination}${carrier}|dur`);
    durationMin = dest.dur + Math.round(between(r, -10, 15));
    segments.push({ carrier, flightNo: flightNo(carrier, origin, destination, idx), origin, destination, departAt, arriveAt: addMinutes(departAt, durationMin + tzMin) });
  }
  const key = `${origin}-${destination}-${carrier}-${idx}-${date}`;
  const hubF = hub === 'CGH' ? 1.05 : hub === 'VCP' ? 0.96 : 1;
  const cash = price(dest.ref * hubF, key, date, asOf, cabin);
  const intl = !isBrazil(destination) || !isBrazil(origin);
  return finalizeLeg({
    provider: 'demo', origin, destination, departAt, arriveAt: segments.at(-1).arriveAt, durationMin, segments,
    cash, awards: awardsFor([carrier], cash, key, asOf, intl), typical: null,
    bookingUrl: googleFlightsUrl(origin, destination, date),
  });
}

function cfbLeg(outbound, date, cabin, asOf) {
  if (!CONFIG.cfbWeekdays.includes(weekday(date))) return [];
  const origin = outbound ? 'CFB' : 'GRU';
  const destination = outbound ? 'GRU' : 'CFB';
  const departAt = `${date}T${outbound ? CFB_LEG.outDep : CFB_LEG.backDep}`;
  const arriveAt = `${date}T${outbound ? CFB_LEG.outArr : CFB_LEG.backArr}`;
  const key = `${origin}-${destination}-LA-${date}`;
  const cash = price(CFB_LEG.ref, key, date, asOf, cabin);
  const flight = outbound ? '3401' : '3400';
  return [finalizeLeg({
    provider: 'demo', origin, destination, departAt, arriveAt, durationMin: CFB_LEG.dur,
    segments: [{ carrier: 'LA', flightNo: flight, origin, destination, departAt, arriveAt }],
    cash, awards: awardsFor(['LA'], cash, key, asOf, false), typical: null,
    bookingUrl: googleFlightsUrl(origin, destination, date),
  })];
}

function hubLegs({ hub, destCode, date, outbound, cabin, asOf }) {
  const dest = DEST_BY_CODE[destCode];
  if (!dest || !dest.from.includes(hub)) return [];
  const legs = [];
  dest.carriers.forEach((carrier, ci) => {
    // Azul sai de Viracopos; GOL/LATAM nacionais também de Congonhas; internacionais só GRU (e Azul em VCP)
    if (hub === 'VCP' && carrier !== 'AD') return;
    if (hub === 'CGH' && !['LA', 'G3'].includes(carrier)) return;
    if (hub === 'GRU' && carrier === 'AD' && dest.region !== 'nacional') return;
    departureTimes(hub, dest, carrier).forEach((depMin, i) => {
      const idx = ci * 10 + i;
      legs.push(buildLeg({
        origin: outbound ? hub : destCode, destination: outbound ? destCode : hub, date, depMin,
        carrier, dest, outbound, cabin, asOf, hub, idx,
      }));
    });
  });
  return legs;
}

// Bilhete único LATAM CFB-GRU-X (conexão protegida)
function throughTicket({ destCode, date, outbound, cabin, asOf }) {
  const dest = DEST_BY_CODE[destCode];
  if (!dest || !dest.carriers.includes('LA') || !dest.from.includes('GRU')) return [];
  const out = [];
  if (outbound) {
    const first = cfbLeg(true, date, cabin, asOf)[0];
    if (!first) return [];
    const cands = [...hubLegs({ hub: 'GRU', destCode, date, outbound, cabin, asOf }), ...hubLegs({ hub: 'GRU', destCode, date: addDays(date, 1), outbound, cabin, asOf })]
      .filter((l) => l.carriers.length === 1 && l.carriers[0] === 'LA' && toMs(l.departAt) - toMs(first.arriveAt) >= 90 * 60000);
    const second = cands.sort((a, b) => toMs(a.departAt) - toMs(b.departAt))[0];
    if (second) out.push([first, second]);
  } else {
    for (const second of [date, addDays(date, 1), addDays(date, 2)].flatMap((dd) => cfbLeg(false, dd, cabin, asOf))) {
      const firstCands = hubLegs({ hub: 'GRU', destCode, date, outbound, cabin, asOf })
        .filter((l) => l.carriers[0] === 'LA' && toMs(second.departAt) - toMs(l.arriveAt) >= 90 * 60000 && toMs(second.departAt) - toMs(l.arriveAt) <= 30 * 3600e3);
      const first = firstCands.sort((a, b) => toMs(b.arriveAt) - toMs(a.arriveAt))[0];
      if (first) { out.push([first, second]); break; }
    }
  }
  return out.map(([a, b]) => {
    const key = `${a.origin}-${b.destination}-LA-thru-${date}`;
    const r = rng(`${key}|thru|${Math.floor(asOf / (6 * 3600e3))}`);
    const cash = Math.round((b.cash + a.cash) * between(r, 0.72, 1.02)); // LATAM costuma "embutir" o trecho regional
    return finalizeLeg({
      provider: 'demo', origin: a.origin, destination: b.destination, departAt: a.departAt, arriveAt: b.arriveAt,
      durationMin: a.durationMin + b.durationMin + Math.round((toMs(b.departAt) - toMs(a.arriveAt)) / 60000),
      segments: [...a.segments, ...b.segments], cash,
      awards: awardsFor(['LA'], cash, key, asOf, !isBrazil(destCode)), typical: null,
      bookingUrl: googleFlightsUrl(a.origin, b.destination, date),
    });
  });
}

export const demoProvider = {
  name: 'demo',
  label: 'Simulação (sem API)',
  paid: false,
  async search({ origin, destination, date, cabin = 'economy', asOf = Date.now() }) {
    if (origin === 'CFB' && SP_HUBS[destination]) return destination === 'GRU' ? cfbLeg(true, date, cabin, asOf) : [];
    if (destination === 'CFB' && SP_HUBS[origin]) return origin === 'GRU' ? cfbLeg(false, date, cabin, asOf) : [];
    if (origin === 'CFB') return throughTicket({ destCode: destination, date, outbound: true, cabin, asOf });
    if (destination === 'CFB') return throughTicket({ destCode: origin, date, outbound: false, cabin, asOf });
    if (SP_HUBS[origin]) return hubLegs({ hub: origin, destCode: destination, date, outbound: true, cabin, asOf });
    if (SP_HUBS[destination]) return hubLegs({ hub: destination, destCode: origin, date, outbound: false, cabin, asOf });
    return [];
  },
};
