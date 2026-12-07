// Atalhos para abrir a busca EM PONTOS de cada programa numa rota e data.
// A página do Radar usa estes links na aba Resgates; você clica, o site abre a busca,
// e o botão "Radar: capturar" lê o resultado.
export function siteSearchUrl(program, { origin, destination, date }) {
  if (program === 'latampass') {
    const q = new URLSearchParams({
      origin, destination, outbound: `${date}T12:00:00.000Z`, inbound: 'null', adt: '1', chd: '0', inf: '0',
      trip: 'OW', cabin: 'Economy', redemption: 'true', sort: 'RECOMMENDED',
    });
    return `https://www.latamairlines.com/br/pt/oferta-voos?${q}`;
  }
  if (program === 'smiles') {
    const q = new URLSearchParams({
      adults: '1', cabin: 'ALL', children: '0', departureDate: String(Date.parse(`${date}T12:00:00-03:00`)), infants: '0',
      isElegible: 'false', isFlexibleDateChecked: 'false', returnDate: '', searchType: 'g3', segments: '1', tripType: '2',
      originAirport: origin, originCity: '', originCountry: '', originAirportIsAny: 'false',
      destinationAirport: destination, destinCity: '', destinCountry: '', destinAirportIsAny: 'false', 'novo-resultado-voos': 'true',
    });
    return `https://www.smiles.com.br/mfe/emissao-passagem/?${q}`;
  }
  if (program === 'azul') {
    // A Azul quer a data em MM/DD/AAAA e os colchetes sem codificar (como o próprio site monta)
    const [y, m, d] = date.split('-');
    const q = [
      ['c[0].ds', origin], ['c[0].std', `${m}/${d}/${y}`], ['c[0].as', destination],
      ['p[0].t', 'ADT'], ['p[0].c', '1'], ['p[0].cp', 'false'], ['f.dl', '3'], ['f.dr', '3'], ['cc', 'PTS'],
    ].map(([k, v]) => `${k}=${v}`).join('&');
    return `https://www.voeazul.com.br/br/pt/home/selecao-voo?${q}`;
  }
  return '#';
}
