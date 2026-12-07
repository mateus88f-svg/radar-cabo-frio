// Google Flights via SerpApi (https://serpapi.com/google-flights-api).
// Uma chamada = uma busca só de ida entre dois aeroportos numa data.
// Só o robô (GitHub Actions) chama a SerpApi: a chave nunca vai para a página.
import { normalizeLocal, minutesBetween } from '../time.js';
import { finalizeLeg, googleFlightsUrl } from '../util.js';

const TRAVEL_CLASS = { economy: 1, premium_economy: 2, business: 3, first: 4 };

function splitFlightNumber(s = '') {
  const m = String(s).trim().match(/^([A-Z0-9]{2})\s*(\d+)$/i);
  return m ? { carrier: m[1].toUpperCase(), flightNo: m[2] } : { carrier: '', flightNo: String(s) };
}

export function mapSerpApi(json, { origin, destination, date }) {
  const insights = json.price_insights || {};
  const typical = Array.isArray(insights.typical_price_range) ? insights.typical_price_range : null;
  const options = [...(json.best_flights || []), ...(json.other_flights || [])];
  const url = json.search_metadata?.google_flights_url || googleFlightsUrl(origin, destination, date);
  return options
    .filter((o) => Number.isFinite(o.price) && Array.isArray(o.flights) && o.flights.length)
    .map((o) => {
      const segments = o.flights.map((f) => {
        const { carrier, flightNo } = splitFlightNumber(f.flight_number);
        return {
          carrier: carrier || (f.airline || '').slice(0, 2).toUpperCase(),
          carrierName: f.airline,
          flightNo,
          origin: f.departure_airport?.id,
          destination: f.arrival_airport?.id,
          departAt: normalizeLocal(f.departure_airport?.time),
          arriveAt: normalizeLocal(f.arrival_airport?.time),
          durationMin: f.duration,
        };
      });
      const departAt = segments[0].departAt;
      const arriveAt = segments.at(-1).arriveAt;
      return finalizeLeg({
        provider: 'serpapi',
        origin: segments[0].origin,
        destination: segments.at(-1).destination,
        departAt, arriveAt,
        durationMin: o.total_duration ?? minutesBetween(departAt, arriveAt),
        segments,
        cash: o.price,
        awards: [],
        typical,
        priceLevel: insights.price_level || null,
        bookingUrl: url,
      });
    });
}

export function serpapiProvider(apiKey) {
  return {
    name: 'serpapi',
    label: 'Google Flights (SerpApi)',
    paid: true,
    async search({ origin, destination, date, cabin = 'economy' }) {
      const params = new URLSearchParams({
        engine: 'google_flights', departure_id: origin, arrival_id: destination, outbound_date: date,
        type: '2', travel_class: String(TRAVEL_CLASS[cabin] || 1), adults: '1',
        currency: 'BRL', hl: 'pt', gl: 'br', api_key: apiKey,
      });
      const res = await fetch(`https://serpapi.com/search.json?${params}`, { signal: AbortSignal.timeout(60000) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.error) {
        // "Google hasn't returned any results" não é erro: só não há voo
        if (/no results|hasn't returned any results/i.test(json.error || '')) return [];
        throw new Error(`SerpApi ${res.status}: ${json.error || res.statusText}`);
      }
      return mapSerpApi(json, { origin, destination, date });
    },
  };
}
