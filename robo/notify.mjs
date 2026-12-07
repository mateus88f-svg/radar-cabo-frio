// Alertas no Telegram e em um webhook qualquer (Zapier, Make, n8n…).
const brl = (n) => `R$ ${Math.round(n).toLocaleString('pt-BR')}`;
const env = (k) => process.env[k]?.trim() || '';

export function alertText(a, { demo = false, siteUrl = '' } = {}) {
  const p = a.payload;
  const lines = [
    `✈️ <b>${a.title}</b>`,
    `${p.label}${p.reference ? ` — ${Math.round(a.pct * 100)}% abaixo da referência (${brl(p.reference)})` : ''}`,
    `📅 ${p.travelDate.split('-').reverse().join('/')} · ${p.carrierNames.join(' + ')} · conexão ${p.connectionAt}${p.protected ? ' (bilhete único)' : ' (autoconexão)'}`,
    `🎯 ${p.pointsLine}  ·  💵 ${brl(a.cash)}`,
  ];
  if (p.bookingUrl) lines.push(`<a href="${p.bookingUrl}">Ver no Google Flights</a>`);
  if (siteUrl) lines.push(`<a href="${siteUrl}#search?dest=${p.dest}&date=${p.travelDate}&dir=${p.direction}">Abrir no Radar</a>`);
  if (demo) lines.push('<i>(modo demonstração — preço simulado)</i>');
  return lines.join('\n');
}

export async function sendNotifications(alerts, opts = {}) {
  const tg = env('TELEGRAM_BOT_TOKEN');
  const chat = env('TELEGRAM_CHAT_ID');
  const hook = env('WEBHOOK_URL');
  const errors = [];
  for (const alert of alerts) {
    const tasks = [];
    if (tg && chat) {
      tasks.push(fetch(`https://api.telegram.org/bot${tg}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chat, text: alertText(alert, opts), parse_mode: 'HTML', disable_web_page_preview: true }),
        signal: AbortSignal.timeout(15000),
      }).then((r) => { if (!r.ok) throw new Error(`Telegram ${r.status}`); }));
    }
    if (hook) {
      tasks.push(fetch(hook, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'deal', demo: !!opts.demo, alert }), signal: AbortSignal.timeout(15000),
      }).then((r) => { if (!r.ok) throw new Error(`Webhook ${r.status}`); }));
    }
    const res = await Promise.allSettled(tasks);
    errors.push(...res.filter((r) => r.status === 'rejected').map((r) => r.reason?.message));
  }
  return { errors, telegram: !!(tg && chat), webhook: !!hook };
}
