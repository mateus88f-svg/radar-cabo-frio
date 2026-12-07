export function hash(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function rng(seed) {
  let a = typeof seed === 'string' ? hash(seed) : seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const between = (r, lo, hi) => lo + (hi - lo) * r();

export function googleFlightsUrl(origin, destination, date) {
  const q = `Flights from ${origin} to ${destination} on ${date} one way`;
  return `https://www.google.com/travel/flights?q=${encodeURIComponent(q)}&curr=BRL&hl=pt-BR`;
}

export function legKey(leg) {
  return `${leg.provider}:${leg.segments.map((s) => `${s.carrier}${s.flightNo}@${s.departAt}`).join('+')}`;
}

export function finalizeLeg(leg) {
  leg.carriers = [...new Set(leg.segments.map((s) => s.carrier))];
  leg.stops = leg.segments.length - 1;
  leg.key = legKey(leg);
  return leg;
}
