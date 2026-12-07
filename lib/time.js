// Horários sempre no fuso local do aeroporto, no formato 'YYYY-MM-DDTHH:mm'.
// Como CFB, GRU, CGH e VCP estão todos no horário de Brasília, comparar chegada e
// partida em São Paulo como horários "ingênuos" é exato.

export const toMs = (local) => Date.parse(`${local.length === 10 ? `${local}T00:00` : local}:00Z`);
export const fromMs = (ms) => new Date(ms).toISOString().slice(0, 16);
export const minutesBetween = (a, b) => Math.round((toMs(b) - toMs(a)) / 60000);
export const addMinutes = (local, min) => fromMs(toMs(local) + min * 60000);
export const addDays = (date, n) => fromMs(toMs(date) + n * 86400000).slice(0, 10);
export const weekday = (date) => new Date(toMs(date)).getUTCDay();
export const dateOf = (local) => local.slice(0, 10);

export function dateRange(center, flex) {
  const out = [];
  for (let i = -flex; i <= flex; i++) out.push(addDays(center, i));
  return out;
}

export function normalizeLocal(s) {
  // '2026-12-10 19:40' | '2026-12-10T19:40:00' | '2026-12-10T19:40:00-03:00' -> '2026-12-10T19:40'
  return String(s).replace(' ', 'T').slice(0, 16);
}
