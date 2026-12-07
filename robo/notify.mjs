// Alertas no Telegram e em um webhook qualquer (Zapier, Make, n8n…).
import { createHash } from 'node:crypto';
const brl = (n) => `R$ ${Math.round(n).toLocaleString('pt-BR')}`;
const env = (k) => process.env[k]?.trim() || '';

// Uma nova tentativa depois de 3 s quando a rede falha (o "fetch failed" do Actions costuma ser passageiro).
async function post(url, body) {
  for (let tentativa = 1; ; tentativa++) {
    try {
      return await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    } catch (e) {
      if (tentativa >= 2) throw e;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

export function alertText(a, { demo = false, siteUrl = '' } = {}) {
  const p = a.payload;
  const lines = [
    `✈️ <b>${a.title}</b>`,
    `${p.label}${p.reference ? ` — ${Math.round(a.pct * 100)}% abaixo da referência (${brl(p.reference)})` : ''}`,
    `📅 ${p.travelDate.split('-').reverse().join('/')} · ${p.carrierNames.join(' + ')} · ${p.connectionAt ? `conexão ${p.connectionAt}${p.protected ? ' (bilhete único)' : ' (autoconexão)'}` : 'sem conexão'}`,
    `🎯 ${p.pointsLine}  ·  💵 ${brl(a.cash)}`,
  ];
  if (p.bookingUrl) lines.push(`<a href="${p.bookingUrl}">Ver no Google Flights</a>`);
  if (siteUrl) lines.push(`<a href="${siteUrl}#search?dest=${p.dest}&date=${p.travelDate}&dir=${p.direction}">Abrir no Radar</a>`);
  if (demo) lines.push('<i>(modo demonstração — preço simulado)</i>');
  return lines.join('\n');
}

// Na primeira vez que o Telegram é configurado (ou o chat muda), manda uma mensagem de boas-vindas
// para confirmar que o bot e o chat estão certos. Guarda só uma impressão (hash) do chat em
// state.telegramHello, porque data/estado.json é público.
export async function telegramHello(state, { siteUrl = '' } = {}) {
  const tg = env('TELEGRAM_BOT_TOKEN');
  const chat = env('TELEGRAM_CHAT_ID');
  if (!tg || !chat) return null;
  const mark = createHash('sha256').update(`radar-cfb|${chat}`).digest('hex').slice(0, 16);
  if (state.telegramHello === mark || state.telegramHello === chat) { state.telegramHello = mark; return null; }
  const text = ['✅ <b>Radar Cabo Frio conectado</b>', 'A partir de agora os alertas de preço chegam aqui.', siteUrl && `<a href="${siteUrl}">Abrir o Radar</a>`].filter(Boolean).join('\n');
  try {
    const r = await post(`https://api.telegram.org/bot${tg}/sendMessage`, { chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true });
    if (!r.ok) return `Telegram ${r.status}: ${(await r.json().catch(() => ({}))).description || 'falhou'}`;
    state.telegramHello = mark;
    return null;
  } catch (e) { return `Telegram: ${e.message}`; }
}

export async function sendNotifications(alerts, opts = {}) {
  const tg = env('TELEGRAM_BOT_TOKEN');
  const chat = env('TELEGRAM_CHAT_ID');
  const hook = env('WEBHOOK_URL');
  const errors = [];
  for (const alert of alerts) {
    const tasks = [];
    if (tg && chat) {
      tasks.push(post(`https://api.telegram.org/bot${tg}/sendMessage`, { chat_id: chat, text: alertText(alert, opts), parse_mode: 'HTML', disable_web_page_preview: true })
        .then((r) => { if (!r.ok) throw new Error(`Telegram ${r.status}`); }, (e) => { throw new Error(`Telegram: ${e.message}`); }));
    }
    if (hook) {
      tasks.push(post(hook, { type: 'deal', demo: !!opts.demo, alert })
        .then((r) => { if (!r.ok) throw new Error(`Webhook ${r.status}`); }, (e) => { throw new Error(`Webhook: ${e.message}`); }));
    }
    const res = await Promise.allSettled(tasks);
    errors.push(...res.filter((r) => r.status === 'rejected').map((r) => r.reason?.message));
  }
  return { errors, telegram: !!(tg && chat), webhook: !!hook };
}
