// Aeroportos, companhias e preços de referência.
//
// `ref` = preço de referência (R$, só ida, econômica) saindo de São Paulo.
// É apenas o "palpite inicial" do detector de oportunidades: assim que o monitor
// acumula histórico (ou a fonte devolve a faixa típica do Google), ele passa a usar
// os dados observados. Ajuste à vontade.
//
// `dur` (min), `tz` (fuso em horas relativo a São Paulo em dez/jan), `carriers`,
// `from` (aeroportos de SP com voo) e `stops` só alimentam o MODO DEMONSTRAÇÃO.

export const ORIGIN = { code: 'CFB', city: 'Cabo Frio', name: 'Aeroporto Internacional de Cabo Frio' };

export const SP_HUBS = {
  GRU: { code: 'GRU', city: 'São Paulo', name: 'Guarulhos' },
  CGH: { code: 'CGH', city: 'São Paulo', name: 'Congonhas' },
  VCP: { code: 'VCP', city: 'Campinas', name: 'Viracopos' },
};

// Tempo de deslocamento terrestre entre aeroportos de SP (minutos, com trânsito razoável).
export const GROUND_MIN = {
  'GRU>CGH': 90, 'CGH>GRU': 90,
  'GRU>VCP': 110, 'VCP>GRU': 110,
  'CGH>VCP': 120, 'VCP>CGH': 120,
};

export const CARRIERS = {
  LA: 'LATAM', G3: 'GOL', AD: 'Azul', TP: 'TAP', IB: 'Iberia', UX: 'Air Europa',
  AF: 'Air France', KL: 'KLM', LH: 'Lufthansa', LX: 'Swiss', BA: 'British Airways',
  AZ: 'ITA Airways', TK: 'Turkish', EK: 'Emirates', QR: 'Qatar', AA: 'American',
  DL: 'Delta', UA: 'United', AC: 'Air Canada', AM: 'Aeroméxico', CM: 'Copa',
  AV: 'Avianca', AR: 'Aerolíneas Argentinas', H2: 'Sky', ET: 'Ethiopian', SA: 'South African',
};

export const REGIONS = {
  nacional: 'Brasil',
  'america-sul': 'América do Sul',
  'america-norte': 'América do Norte',
  caribe: 'Caribe e México',
  europa: 'Europa',
  'oriente-medio': 'Oriente Médio',
  africa: 'África',
  asia: 'Ásia',
};

const d = (code, city, country, region, ref, dur, tz, carriers, from, stops = 0) =>
  ({ code, city, country, region, ref, dur, tz, carriers, from, stops });

export const DESTINATIONS = [
  // São Paulo: só o voo Cabo Frio <-> Guarulhos, sem conexão (ref 0: a referência é a do próprio trecho)
  d('GRU', 'São Paulo', 'Brasil', 'nacional', 0, 80, 0, ['LA'], []),
  // Brasil
  d('NAT', 'Natal', 'Brasil', 'nacional', 650, 205, 0, ['LA', 'G3', 'AD'], ['GRU', 'CGH', 'VCP']),
  d('FOR', 'Fortaleza', 'Brasil', 'nacional', 700, 210, 0, ['LA', 'G3', 'AD'], ['GRU', 'CGH', 'VCP']),
  d('REC', 'Recife', 'Brasil', 'nacional', 620, 195, 0, ['LA', 'G3', 'AD'], ['GRU', 'CGH', 'VCP']),
  d('SSA', 'Salvador', 'Brasil', 'nacional', 520, 140, 0, ['LA', 'G3', 'AD'], ['GRU', 'CGH', 'VCP']),
  d('MCZ', 'Maceió', 'Brasil', 'nacional', 640, 170, 0, ['LA', 'G3', 'AD'], ['GRU', 'CGH', 'VCP']),
  d('JPA', 'João Pessoa', 'Brasil', 'nacional', 680, 200, 0, ['LA', 'G3', 'AD'], ['GRU', 'VCP']),
  d('BPS', 'Porto Seguro', 'Brasil', 'nacional', 600, 115, 0, ['LA', 'G3', 'AD'], ['GRU', 'VCP']),
  d('FEN', 'Fernando de Noronha', 'Brasil', 'nacional', 1600, 330, 1, ['G3', 'AD'], ['GRU', 'VCP'], 1),
  d('FLN', 'Florianópolis', 'Brasil', 'nacional', 380, 70, 0, ['LA', 'G3', 'AD'], ['GRU', 'CGH', 'VCP']),
  d('POA', 'Porto Alegre', 'Brasil', 'nacional', 420, 95, 0, ['LA', 'G3', 'AD'], ['GRU', 'CGH', 'VCP']),
  d('IGU', 'Foz do Iguaçu', 'Brasil', 'nacional', 480, 100, 0, ['LA', 'G3', 'AD'], ['GRU', 'VCP']),
  d('BSB', 'Brasília', 'Brasil', 'nacional', 420, 100, 0, ['LA', 'G3', 'AD'], ['GRU', 'CGH', 'VCP']),
  d('CNF', 'Belo Horizonte', 'Brasil', 'nacional', 350, 70, 0, ['LA', 'G3', 'AD'], ['GRU', 'CGH', 'VCP']),
  d('MAO', 'Manaus', 'Brasil', 'nacional', 950, 240, -1, ['LA', 'G3', 'AD'], ['GRU', 'VCP']),
  d('BEL', 'Belém', 'Brasil', 'nacional', 850, 210, 0, ['LA', 'G3', 'AD'], ['GRU', 'VCP']),
  // América do Sul
  d('EZE', 'Buenos Aires', 'Argentina', 'america-sul', 1000, 175, 0, ['LA', 'AR', 'G3'], ['GRU']),
  d('SCL', 'Santiago', 'Chile', 'america-sul', 1250, 245, 0, ['LA', 'H2'], ['GRU']),
  d('MVD', 'Montevidéu', 'Uruguai', 'america-sul', 1100, 160, 0, ['LA', 'G3'], ['GRU']),
  d('LIM', 'Lima', 'Peru', 'america-sul', 1500, 300, -2, ['LA'], ['GRU']),
  d('BOG', 'Bogotá', 'Colômbia', 'america-sul', 1700, 380, -2, ['AV', 'LA'], ['GRU']),
  d('BRC', 'Bariloche', 'Argentina', 'america-sul', 1700, 260, 0, ['LA', 'AR', 'G3'], ['GRU']),
  // América do Norte
  d('MIA', 'Miami', 'EUA', 'america-norte', 2600, 510, -2, ['LA', 'AA'], ['GRU']),
  d('MCO', 'Orlando', 'EUA', 'america-norte', 2600, 525, -2, ['LA', 'AD', 'G3'], ['GRU', 'VCP']),
  d('FLL', 'Fort Lauderdale', 'EUA', 'america-norte', 2500, 510, -2, ['AD', 'G3'], ['VCP', 'GRU']),
  d('JFK', 'Nova York', 'EUA', 'america-norte', 2900, 595, -2, ['LA', 'AA', 'DL'], ['GRU']),
  d('LAX', 'Los Angeles', 'EUA', 'america-norte', 3500, 740, -5, ['LA'], ['GRU']),
  d('YYZ', 'Toronto', 'Canadá', 'america-norte', 3600, 610, -2, ['AC'], ['GRU']),
  // Caribe e México
  d('CUN', 'Cancún', 'México', 'caribe', 2700, 600, -2, ['LA', 'CM', 'AM'], ['GRU'], 1),
  d('MEX', 'Cidade do México', 'México', 'caribe', 2600, 600, -3, ['AM', 'LA'], ['GRU']),
  d('PUJ', 'Punta Cana', 'Rep. Dominicana', 'caribe', 2900, 520, -1, ['G3', 'CM'], ['GRU'], 1),
  // Europa
  d('LIS', 'Lisboa', 'Portugal', 'europa', 3200, 590, 3, ['TP', 'LA', 'AD'], ['GRU', 'VCP']),
  d('OPO', 'Porto', 'Portugal', 'europa', 3300, 580, 3, ['TP', 'AD'], ['GRU', 'VCP']),
  d('MAD', 'Madri', 'Espanha', 'europa', 3300, 610, 4, ['IB', 'UX', 'LA'], ['GRU']),
  d('BCN', 'Barcelona', 'Espanha', 'europa', 3500, 640, 4, ['LA', 'IB'], ['GRU']),
  d('FRA', 'Frankfurt', 'Alemanha', 'europa', 3800, 680, 4, ['LH', 'LA'], ['GRU']),
  d('MUC', 'Munique', 'Alemanha', 'europa', 3900, 690, 4, ['LH'], ['GRU']),
  d('CDG', 'Paris', 'França', 'europa', 3600, 665, 4, ['AF', 'LA'], ['GRU']),
  d('LHR', 'Londres', 'Reino Unido', 'europa', 3900, 700, 3, ['BA', 'LA'], ['GRU']),
  d('FCO', 'Roma', 'Itália', 'europa', 3700, 690, 4, ['AZ', 'LA'], ['GRU']),
  d('MXP', 'Milão', 'Itália', 'europa', 3600, 680, 4, ['LA', 'AZ'], ['GRU']),
  d('AMS', 'Amsterdã', 'Holanda', 'europa', 3700, 690, 4, ['KL'], ['GRU']),
  d('ZRH', 'Zurique', 'Suíça', 'europa', 4000, 700, 4, ['LX'], ['GRU']),
  d('IST', 'Istambul', 'Turquia', 'europa', 4200, 760, 6, ['TK'], ['GRU']),
  // Oriente Médio, África, Ásia
  d('DXB', 'Dubai', 'Emirados Árabes', 'oriente-medio', 4500, 860, 7, ['EK'], ['GRU']),
  d('DOH', 'Doha', 'Catar', 'oriente-medio', 4500, 870, 6, ['QR'], ['GRU']),
  d('JNB', 'Joanesburgo', 'África do Sul', 'africa', 3800, 575, 5, ['LA', 'ET'], ['GRU']),
  d('NRT', 'Tóquio', 'Japão', 'asia', 6500, 1500, 12, ['EK', 'QR', 'TK'], ['GRU'], 1),
];

export const DEST_BY_CODE = Object.fromEntries(DESTINATIONS.map((x) => [x.code, x]));

// Trecho Cabo Frio <-> Guarulhos (LATAM, E195-E2). Horários divulgados para dez/2026:
// GRU 17:50 -> CFB 19:00 e CFB 19:40 -> GRU 21:00, às segundas, quintas, sextas e domingos.
export const CFB_LEG = { ref: 480, outDep: '19:40', outArr: '21:00', backDep: '17:50', backArr: '19:00', dur: 80 };

const BR = new Set(['CFB', 'GRU', 'CGH', 'VCP', 'GIG', 'SDU', ...DESTINATIONS.filter((x) => x.country === 'Brasil').map((x) => x.code)]);
export const isBrazil = (code) => BR.has(code);

export const DEFAULT_WATCHLIST = ['GRU', 'SSA', 'REC', 'FOR', 'NAT', 'MCZ', 'BPS', 'FLN'];

export const CABIN_MULT = { economy: 1, premium_economy: 1.8, business: 4.2, first: 7 };
export const CABIN_LABEL = { economy: 'Econômica', premium_economy: 'Premium Economy', business: 'Executiva', first: 'Primeira' };

export function placeLabel(code) {
  if (code === ORIGIN.code) return ORIGIN.city;
  if (SP_HUBS[code]) return `${SP_HUBS[code].city} (${SP_HUBS[code].name})`;
  return DEST_BY_CODE[code]?.city || code;
}
