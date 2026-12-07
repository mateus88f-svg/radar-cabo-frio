// Tudo em pontos: cada trecho pode ser pago em dinheiro OU em pontos, e o app escolhe
// a combinação mais barata usando o "valor do milheiro" (R$ por 1.000 pontos) de cada programa.

export const PROGRAMS = {
  latampass: { name: 'LATAM Pass' },
  smiles: { name: 'Smiles' },
  azul: { name: 'Azul Fidelidade' },
  tap: { name: 'TAP Miles&Go' },
};
export const programName = (p) => PROGRAMS[p]?.name || p;
export const milheiroOf = (settings, program) => settings.milheiro?.[program] ?? 25;

// Quantos pontos do programa equivalem a um valor em reais (pelo valor do milheiro)
export const toPoints = (brl, program, settings) => Math.round((brl / milheiroOf(settings, program)) * 10) * 100;

export function payOptions(leg, settings) {
  const opts = [];
  if (Number.isFinite(leg.cash)) opts.push({ kind: 'cash', brl: leg.cash, effective: leg.cash });
  for (const a of leg.awards || []) {
    const m = milheiroOf(settings, a.program);
    const effective = Math.round((a.points * m) / 1000 + a.taxes);
    // Quanto cada 1.000 pontos "rendem" neste resgate, comparado a pagar em dinheiro
    const cpm = Number.isFinite(leg.cash) ? Math.round(((leg.cash - a.taxes) / a.points) * 1000 * 100) / 100 : null;
    const verdict = cpm == null ? null : cpm >= m * 1.4 ? 'excelente' : cpm >= m ? 'bom' : 'ruim';
    opts.push({ kind: 'award', program: a.program, points: a.points, taxes: a.taxes, taxesEstimated: !!a.taxesEstimated, effective, cpm, milheiro: m, verdict });
  }
  return opts.sort((a, b) => a.effective - b.effective);
}

// Melhor forma de pagar a viagem inteira (pode misturar: trecho 1 em pontos, trecho 2 em dinheiro)
export function bestPayment(legs, settings) {
  const perLeg = legs.map((l) => payOptions(l, settings));
  if (perLeg.some((o) => !o.length)) return null;
  const choice = perLeg.map((o) => o[0]);
  return {
    choice,
    effective: choice.reduce((s, c) => s + c.effective, 0),
    cashPart: choice.filter((c) => c.kind === 'cash').reduce((s, c) => s + c.brl, 0),
    pointsParts: groupPoints(choice.filter((c) => c.kind === 'award')),
    taxes: choice.filter((c) => c.kind === 'award').reduce((s, c) => s + c.taxes, 0),
  };
}

// Viagem inteira só com pontos (se todos os trechos tiverem resgate)
export function allPoints(legs, settings) {
  const perLeg = legs.map((l) => payOptions(l, settings).filter((o) => o.kind === 'award'));
  if (perLeg.some((o) => !o.length)) return null;
  const choice = perLeg.map((o) => o[0]);
  return {
    choice,
    parts: groupPoints(choice),
    taxes: choice.reduce((s, c) => s + c.taxes, 0),
    effective: choice.reduce((s, c) => s + c.effective, 0),
    excellent: choice.some((c) => c.verdict === 'excelente'),
  };
}

function groupPoints(choices) {
  const by = {};
  for (const c of choices) by[c.program] = (by[c.program] || 0) + c.points;
  return Object.entries(by).map(([program, points]) => ({ program, name: programName(program), points }));
}
