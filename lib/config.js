// Configuração compartilhada entre a página (navegador) e o robô (GitHub Actions).
// Os valores vêm do arquivo config.json do repositório; aqui ficam só os padrões.

export const CONFIG = {
  cfbWeekdays: [0, 1, 4, 5],   // dias com voo LATAM CFB<->GRU (0=dom … 6=sáb). Dez/2026: seg, qui, sex, dom
  leg1Hubs: ['GRU'],           // aeroportos de SP consultados no trecho saindo de CFB
  monitorHubs: ['GRU'],        // hubs que o monitor consulta (menos hubs = menos consultas pagas); a busca manual usa todos
  monitorDatesPerTick: 1,      // datas por destino a cada rodada do monitor
  maxApiCallsPerDay: 300,      // teto de chamadas pagas (SerpApi) por dia
  maxApiCallsPerMonth: 240,    // teto mensal (plano grátis da SerpApi = 250/mês; 10 de folga)
  monitorShare: 0.75,          // fatia do mês para o monitor; o resto fica para as suas buscas
  cacheTtlMin: 180,            // validade do cache de preços
  horizonDays: 150,            // até quantos dias à frente o monitor procura
};

export function configure(patch = {}) {
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null || !(k in CONFIG)) continue;
    CONFIG[k] = Array.isArray(CONFIG[k]) ? [...v] : Number.isFinite(CONFIG[k]) ? Number(v) : v;
  }
  return CONFIG;
}

export const DEFAULT_SETTINGS = {
  display: 'points',            // 'points' | 'cash'
  preferredProgram: 'latampass',
  // Valor do milheiro (R$ por 1.000 pontos): quanto vale (ou custa) cada ponto no mercado
  milheiro: { latampass: 28, smiles: 17, azul: 16, tap: 30 },
  alertMinPct: 0.2,             // alerta quando o preço estiver >= 20% abaixo da referência
  bufferIntlMin: 150,           // antecedência no aeroporto p/ voo internacional (autoconexão)
  bufferDomMin: 90,             // idem nacional
  deplaneMin: 30,               // desembarque + retirada de bagagem
  maxLayoverHours: 28,          // conexão máxima (permite pernoite em SP)
};

export function mergeSettings(...layers) {
  const out = { ...DEFAULT_SETTINGS, milheiro: { ...DEFAULT_SETTINGS.milheiro } };
  for (const l of layers) {
    if (!l) continue;
    Object.assign(out, l, { milheiro: { ...out.milheiro, ...(l.milheiro || {}) } });
  }
  return out;
}

// Data de hoje no horário de Brasília (UTC-3)
export const today = (t = Date.now()) => new Date(t - 3 * 3600e3).toISOString().slice(0, 10);

export const DEFAULT_WATCH = (dest, i) => ({ id: i + 1, dest, direction: 'out', cabin: 'economy', horizon_days: 150, max_price: null, enabled: true });
