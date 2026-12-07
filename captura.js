// "Radar: capturar resgates": código do botão nos favoritos.
// Roda dentro da página da LATAM, Smiles ou Azul, no SEU navegador, quando VOCÊ clica no favorito.
// Ele não faz nenhuma requisição ao site: só observa as respostas que a própria página recebe
// enquanto você busca, extrai voos, pontos e taxas, e manda para o Radar pelo endereço (#importar=…).
// Nenhum cookie, login ou dado pessoal é lido ou enviado.
// A página do Radar embrulha este arquivo em (function(){ var RADAR_URL = '…'; <este código> })().
/* global RADAR_URL */

if (window.__radarCaptura) { window.__radarCaptura.show(); return; }

var pad = function (n) { return String(n).padStart(2, '0'); };
// '2027-02-11T19:40:00-03:00' | '2027-02-11 19:40' | 1797000000000 -> '2027-02-11T19:40' (horário local do aeroporto)
var localTime = function (v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') { var d = new Date(v - 3 * 3600e3); return d.toISOString().slice(0, 16); }
  var s = String(v).replace(' ', 'T');
  var m = s.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/);
  if (m) return m[1] + 'T' + m[2] + ':' + m[3];
  m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})\s*(\d{2}):(\d{2})/); // 11/02/2027 19:40
  return m ? m[3] + '-' + m[2] + '-' + m[1] + 'T' + m[4] + ':' + m[5] : null;
};
var dayOf = function (v) { var t = localTime(v); return t ? t.slice(0, 10) : null; };
var num = function (v) { if (v == null) return null; var n = typeof v === 'number' ? v : Number(String(v).replace(/[^\d.,-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
var CABIN = function (s) {
  s = String(s || '').toUpperCase();
  if (/FIRST|PRIMEIRA/.test(s)) return 'F';
  if (/PREMIUM.?(ECON|PLUS)|PREMIUM_ECONOMY|^W$/.test(s)) return 'W';
  if (/BUSINESS|EXECUTIV|PREMIUM|^J$|^C$/.test(s)) return 'J';
  return 'Y';
};
var flightCode = function (carrier, n) { return carrier && n != null ? String(carrier).toUpperCase() + String(n).replace(/^0+/, '') : null; };
var walk = function (o, fn, depth) {
  depth = depth || 0;
  if (!o || typeof o !== 'object' || depth > 12) return;
  fn(o);
  for (var k in o) if (o[k] && typeof o[k] === 'object') walk(o[k], fn, depth + 1);
};

// ---------------------------------------------------------------------------
// Leitores por site. Cada um recebe o JSON de uma resposta e devolve
// [{ origin, destination, date, trips: [{cabin, flights, carriers, departAt, arriveAt, stops, points, taxes, seats}] }]
// ---------------------------------------------------------------------------

// LATAM: busca com "usar pontos" (redemption=true). Resposta do BFF air-offers: content[] com summary e itinerary.
function parseLatam(json, url) {
  var q = new URL(url, location.href).searchParams;
  var page = new URL(location.href).searchParams;
  var out = [];
  var list = json && (json.content || json.data && json.data.content);
  if (!Array.isArray(list)) return out;
  var trips = [];
  list.forEach(function (o) {
    var sum = o.summary || o;
    var itin = o.itinerary || sum.itinerary || [];
    var segs = itin.map(function (s) { var f = s.flight || s; return { carrier: (f.airlineCode || f.operatingAirlineCode || 'LA').toUpperCase(), n: f.flightNumber, from: s.origin || f.origin, to: s.destination || f.destination, dep: s.departure || f.departure, arr: s.arrival || f.arrival }; });
    var brands = sum.brands || o.brands || [];
    var options = brands.length ? brands : [{ price: sum.lowestPrice, cabin: { id: 'Y' } }];
    options.forEach(function (b) {
      var price = b.price || b.lowestPrice || {};
      var points = num(price.amount != null ? price.amount : price.points);
      var cur = String(price.currency || price.currencyCode || '').toUpperCase();
      if (!points || (cur && !/PTS|POINT|LATAM|MILES|LTP/.test(cur))) return;
      var taxes = b.taxes || b.price && b.price.taxes || sum.taxes;
      trips.push({
        cabin: CABIN(b.cabin && (b.cabin.label || b.cabin.id) || b.cabinType || b.id),
        flights: segs.map(function (s) { return flightCode(s.carrier, s.n); }).filter(Boolean),
        carriers: segs.map(function (s) { return s.carrier; }).filter(function (c, i, a) { return c && a.indexOf(c) === i; }),
        departAt: localTime(sum.origin && sum.origin.departure || segs[0] && segs[0].dep),
        arriveAt: localTime(sum.destination && sum.destination.arrival || segs.length && segs[segs.length - 1].arr),
        stops: sum.stopQuantity != null ? sum.stopQuantity : Math.max(0, segs.length - 1),
        points: points,
        taxes: num(taxes && (taxes.amount != null ? taxes.amount : taxes)),
        seats: num(b.seatsAvailable || b.availableSeats),
      });
    });
  });
  var first = list[0] && (list[0].summary || list[0]);
  out.push({
    origin: (q.get('origin') || page.get('origin') || first && first.origin && first.origin.iataCode || '').toUpperCase(),
    destination: (q.get('destination') || page.get('destination') || first && first.destination && first.destination.iataCode || '').toUpperCase(),
    date: dayOf(q.get('outFrom') || q.get('outbound') || page.get('outbound')) || (trips[0] && trips[0].departAt && trips[0].departAt.slice(0, 10)),
    trips: trips,
  });
  return out;
}

// Smiles: emissão de passagem. Resposta: requestedFlightSegmentList[].flightList[] com legList e fareList (miles).
function parseSmiles(json, url) {
  var out = [];
  var segsList = json && json.requestedFlightSegmentList;
  if (!Array.isArray(segsList)) return out;
  var q = new URL(url, location.href).searchParams;
  segsList.forEach(function (seg) {
    var trips = [];
    (seg.flightList || []).forEach(function (f) {
      var legs = f.legList || [];
      var flights = legs.map(function (l) { return flightCode(l.marketingAirline && l.marketingAirline.code || l.operationAirline && l.operationAirline.code, l.flightNumber); }).filter(Boolean);
      var carriers = legs.map(function (l) { return (l.marketingAirline && l.marketingAirline.code || '').toUpperCase(); }).filter(function (c, i, a) { return c && a.indexOf(c) === i; });
      // Só o preço todo em milhas; "Smiles e dinheiro" (SMILES_MONEY) e o preço de clube ficam de fora
      var fares = (f.fareList || []).filter(function (x) { return /^SMILES$/i.test(x.type) && num(x.miles); });
      if (!fares.length) fares = (f.fareList || []).filter(function (x) { return !/MONEY|CLUB/i.test(x.type || '') && num(x.miles); });
      fares.forEach(function (x) {
        trips.push({
          cabin: CABIN(f.cabin || x.cabin), flights: flights, carriers: carriers,
          departAt: localTime(f.departure && f.departure.date), arriveAt: localTime(f.arrival && f.arrival.date),
          stops: f.stops != null ? f.stops : Math.max(0, legs.length - 1), points: num(x.miles),
          taxes: num(x.airlineTax || x.boardingTax || (x.g3 && x.g3.costTax)), seats: num(f.availableSeats),
        });
      });
    });
    var first = seg.flightList && seg.flightList[0];
    out.push({
      origin: (q.get('originAirportCode') || first && first.departure && first.departure.airport && first.departure.airport.code || '').toUpperCase(),
      destination: (q.get('destinationAirportCode') || first && first.arrival && first.arrival.airport && first.arrival.airport.code || '').toUpperCase(),
      date: q.get('departureDate') ? dayOf(/^\d+$/.test(q.get('departureDate')) ? Number(q.get('departureDate')) : q.get('departureDate')) : (trips[0] && trips[0].departAt && trips[0].departAt.slice(0, 10)),
      trips: trips,
    });
  });
  return out;
}

// Azul: busca com pontos (cc=PTS). Resposta da disponibilidade: data.trips[].journeys[] com segments e fares.
function parseAzul(json) {
  var out = [];
  var tripsArr = json && json.data && json.data.trips;
  if (!Array.isArray(tripsArr)) return out;
  tripsArr.forEach(function (t) {
    var trips = [];
    (t.journeys || []).forEach(function (j) {
      var segs = j.segments || [];
      var flights = segs.map(function (s) { var id = s.identifier || {}; return flightCode(id.carrierCode, id.flightNumber); }).filter(Boolean);
      var carriers = segs.map(function (s) { return ((s.identifier || {}).carrierCode || '').toUpperCase(); }).filter(function (c, i, a) { return c && a.indexOf(c) === i; });
      var jid = j.identifier || {};
      (j.fares || []).forEach(function (fare) {
        var best = null;
        walk(fare, function (o) {
          var p = o.points && (o.points.amount != null ? o.points.amount : o.points);
          var v = num(p != null ? p : o.pointsAmount);
          if (v && (!best || v < best.points)) best = { points: v, taxes: num(o.money && (o.money.amount != null ? o.money.amount : o.money) || o.taxes || o.moneyAmount) };
        });
        if (!best) return;
        trips.push({
          cabin: CABIN(fare.productClass && fare.productClass.name || fare.cabin || fare.fareFamily), flights: flights, carriers: carriers,
          departAt: localTime(jid.std || segs[0] && (segs[0].identifier || {}).std), arriveAt: localTime(jid.sta || segs.length && (segs[segs.length - 1].identifier || {}).sta),
          stops: Math.max(0, segs.length - 1), points: best.points, taxes: best.taxes, seats: num(fare.availableCount),
        });
      });
    });
    var first = t.journeys && t.journeys[0] && t.journeys[0].identifier || {};
    out.push({ origin: (t.departureStation || first.departureStation || '').toUpperCase(), destination: (t.arrivalStation || first.arrivalStation || '').toUpperCase(), date: dayOf(t.std || first.std), trips: trips });
  });
  return out;
}

var SITES = [
  { program: 'latampass', name: 'LATAM Pass', host: /(^|\.)latamairlines\.com$/, api: /air-offers|offers\/search|redemption/i, parse: parseLatam, tip: 'Marque "Usar pontos" na busca.' },
  { program: 'smiles', name: 'Smiles', host: /(^|\.)smiles\.com\.br$/, api: /flightsearch|airlines\/search/i, parse: parseSmiles, tip: 'Use a emissão de passagem com milhas.' },
  { program: 'azul', name: 'Azul Fidelidade', host: /(^|\.)voeazul\.com\.br$/, api: /availability/i, parse: parseAzul, tip: 'Marque "Usar pontos" na busca.' },
];
var site = SITES.filter(function (s) { return s.host.test(location.hostname); })[0];
if (!site) { alert('Radar Cabo Frio: abra a busca em pontos no site da LATAM, Smiles ou Azul e clique no favorito de novo.'); return; }

var captures = {};   // 'GRU-LIS-2027-02-11' -> captura
var seen = 0;        // respostas JSON da busca vistas
var lastError = '';
var samples = [];    // para diagnóstico: estrutura das respostas não reconhecidas (sem valores)

function shape(o, depth) {
  depth = depth || 0;
  if (Array.isArray(o)) return o.length ? [shape(o[0], depth + 1)] : [];
  if (o && typeof o === 'object') { if (depth > 6) return '{…}'; var r = {}; Object.keys(o).slice(0, 40).forEach(function (k) { r[k] = shape(o[k], depth + 1); }); return r; }
  return typeof o;
}

function handle(url, json) {
  if (!site.api.test(url)) return;
  seen++;
  try {
    var caps = site.parse(json, url) || [];
    var ok = 0;
    caps.forEach(function (c) {
      if (!/^[A-Z]{3}$/.test(c.origin) || !/^[A-Z]{3}$/.test(c.destination) || !/^\d{4}-\d{2}-\d{2}$/.test(c.date || '')) return;
      var key = c.origin + '-' + c.destination + '-' + c.date;
      var cur = captures[key];
      // A mesma busca pode chegar em partes: junta as viagens
      captures[key] = { origin: c.origin, destination: c.destination, date: c.date, trips: (cur ? cur.trips : []).concat(c.trips) };
      ok++;
    });
    if (!ok && samples.length < 3) samples.push({ url: url.split('?')[0], shape: shape(json) });
  } catch (e) {
    lastError = e.message;
    if (samples.length < 3) samples.push({ url: url.split('?')[0], error: e.message, shape: shape(json) });
  }
  render();
}

// Observa fetch e XMLHttpRequest da página (só lê as respostas; não altera nada)
var origFetch = window.fetch;
window.fetch = function (input, init) {
  var p = origFetch.apply(this, arguments);
  var url = typeof input === 'string' ? input : input && input.url || '';
  p.then(function (res) {
    var ct = res.headers.get('content-type') || '';
    if (site.api.test(url) && /json/.test(ct)) res.clone().json().then(function (j) { handle(url, j); }).catch(function () {});
  }).catch(function () {});
  return p;
};
var origOpen = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function (method, url) {
  this.__radarUrl = String(url);
  this.addEventListener('load', function () {
    var u = this.__radarUrl;
    if (!site.api.test(u)) return;
    try {
      var j = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);
      handle(u, j);
    } catch (e) { /* não era JSON */ }
  });
  return origOpen.apply(this, arguments);
};

// ---------- painel ----------
var host = document.createElement('div');
host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647';
var root = host.attachShadow({ mode: 'open' });
document.documentElement.appendChild(host);

function total() { var n = 0; for (var k in captures) n += captures[k].trips.length; return n; }

function render() {
  var keys = Object.keys(captures);
  var lines = keys.map(function (k) {
    var c = captures[k];
    var min = c.trips.reduce(function (m, t) { return t.cabin === 'Y' && (m == null || t.points < m) ? t.points : m; }, null);
    return '<li>' + c.origin + ' → ' + c.destination + ' · ' + c.date.split('-').reverse().join('/') + ': <b>' + (c.trips.length ? c.trips.length + ' opções' + (min ? ', desde ' + min.toLocaleString('pt-BR') + ' pts' : '') : 'sem resgate') + '</b></li>';
  }).join('');
  root.innerHTML = '<style>' +
    '.b{font:14px/1.4 system-ui,sans-serif;background:#0b3d5c;color:#fff;border-radius:14px;padding:14px 16px;width:300px;box-shadow:0 10px 30px rgba(0,0,0,.35)}' +
    '.t{font-weight:700;margin-bottom:6px}.m{opacity:.85;font-size:12.5px}ul{margin:8px 0;padding-left:18px;max-height:160px;overflow:auto}' +
    'button{font:inherit;border:0;border-radius:9px;padding:8px 12px;cursor:pointer;margin:6px 6px 0 0}.p{background:#ffb547;color:#1a1a1a;font-weight:700}.g{background:rgba(255,255,255,.15);color:#fff}' +
    'button:disabled{opacity:.45;cursor:default}</style>' +
    '<div class="b"><div class="t">✈ Radar: ' + site.name + '</div>' +
    (keys.length ? '<ul>' + lines + '</ul>' : '<div class="m">Capturando… Faça (ou refaça) a busca em pontos nesta página. ' + site.tip + '</div>') +
    (seen && !keys.length ? '<div class="m">Vi ' + seen + ' resposta(s) da busca, mas não reconheci o formato.' + (lastError ? ' (' + lastError + ')' : '') + '</div>' : '') +
    '<button class="p" id="send"' + (keys.length ? '' : ' disabled') + '>Enviar ao Radar (' + total() + ')</button>' +
    '<button class="g" id="close">Fechar</button>' +
    (samples.length ? '<button class="g" id="diag">Copiar diagnóstico</button>' : '') + '</div>';
  root.getElementById('send').onclick = send;
  root.getElementById('close').onclick = function () { host.style.display = 'none'; };
  var d = root.getElementById('diag');
  if (d) d.onclick = function () { navigator.clipboard.writeText(JSON.stringify({ site: location.hostname, samples: samples }, null, 1)).then(function () { d.textContent = 'Copiado!'; }); };
}

function send() {
  var payload = { v: 1, program: site.program, site: location.hostname, capturedAt: Date.now(), captures: Object.keys(captures).map(function (k) { return captures[k]; }) };
  var stream = new Blob([JSON.stringify(payload)]).stream().pipeThrough(new CompressionStream('gzip'));
  new Response(stream).arrayBuffer().then(function (buf) {
    var bytes = new Uint8Array(buf);
    var bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    var b64 = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    window.open(RADAR_URL + '#importar=' + b64, '_blank', 'noopener');
    captures = {};
    render();
  });
}

window.__radarCaptura = { show: function () { host.style.display = ''; render(); } };
render();
