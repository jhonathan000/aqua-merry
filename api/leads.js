const { Pool } = require('pg');
const pool = global.__aquaMerryPool || new Pool({
  connectionString: process.env.POSTGRES_URL || process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }, max: 2, idleTimeoutMillis: 10000, connectionTimeoutMillis: 8000
});
global.__aquaMerryPool = pool;
const allowed = {
  eventType: ['Casamento','Aniversário','Batizado','Evento corporativo','Outro evento'],
  guests: ['Até 50','51 a 100','101 a 160','Mais de 160','Ainda não definido'],
  interest: ['Aquarelas ao vivo para os convidados','Pintura ao vivo dos noivos ou anfitriões','Quero conversar sobre as possibilidades'],
  budget: ['R$ 3.000 a R$ 6.000','R$ 6.000 a R$ 10.000','Acima de R$ 10.000','Ainda estou definindo']
};
const clean = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
async function sendJson(url, headers, payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    return await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal: controller.signal });
  } finally { clearTimeout(timer); }
}
async function notifyLead(lead, id) {
  const tasks = [];
  if (process.env.RESEND_API_KEY && process.env.LEAD_NOTIFICATION_EMAIL && process.env.LEAD_NOTIFICATION_FROM) {
    const text = [
      'Novo lead recebido pela Aqua Merry', '',
      'Nome: ' + lead.name, 'WhatsApp: ' + lead.phone,
      'Evento: ' + lead.eventType, 'Data/período: ' + lead.eventDate,
      'Local: ' + lead.city, 'Convidados: ' + lead.guests,
      'Interesse: ' + lead.interest, 'Investimento: ' + lead.budget,
      lead.notes ? 'Observações: ' + lead.notes : '',
      'Origem: ' + (lead.utmSource || 'direto') + (lead.utmCampaign ? ' / ' + lead.utmCampaign : ''),
      'ID do lead: ' + id, '', 'Abrir painel: https://www.aquamerry.com.br/leads-admin.html'
    ].filter(Boolean).join('\n');
    tasks.push(sendJson('https://api.resend.com/emails', {
      Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json'
    }, { from: process.env.LEAD_NOTIFICATION_FROM, to: [process.env.LEAD_NOTIFICATION_EMAIL], subject: 'Novo lead Aqua Merry — ' + lead.name, text }));
  }
  if (process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_NOTIFICATION_TO && process.env.WHATSAPP_TEMPLATE_NAME) {
    const version = process.env.WHATSAPP_API_VERSION || 'v22.0';
    const params = [lead.name, lead.phone, lead.eventType, lead.eventDate, lead.city, lead.budget].map(text => ({ type: 'text', text: String(text || '-') }));
    tasks.push(sendJson('https://graph.facebook.com/' + version + '/' + encodeURIComponent(process.env.WHATSAPP_PHONE_NUMBER_ID) + '/messages', {
      Authorization: 'Bearer ' + process.env.WHATSAPP_ACCESS_TOKEN, 'Content-Type': 'application/json'
    }, { messaging_product: 'whatsapp', to: process.env.WHATSAPP_NOTIFICATION_TO.replace(/\D/g, ''), type: 'template', template: { name: process.env.WHATSAPP_TEMPLATE_NAME, language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE || 'pt_BR' }, components: [{ type: 'body', parameters: params }] } }));
  }
  if (!tasks.length) { console.info('lead_notification_skipped_no_provider'); return; }
  const results = await Promise.allSettled(tasks);
  results.forEach(async (result) => {
    if (result.status === 'rejected') { console.error('lead_notification_failed', result.reason?.name || 'network_error'); return; }
    if (!result.value.ok) console.error('lead_notification_failed', 'provider_http_' + result.value.status);
    else console.info('lead_notification_sent');
  });
}
module.exports = async (req, res) => {
  res.setHeader('Cache-Control','no-store');
  if (req.method !== 'POST') { res.setHeader('Allow','POST'); return res.status(405).json({error:'Método não permitido.'}); }
  const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body); } catch { return null; } })() : req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) return res.status(400).json({error:'Dados inválidos.'});
  if (clean(body.company,120)) return res.status(200).json({ok:true});
  const lead = {
    name: clean(body.name,100), phone: clean(body.phone,30).replace(/[^+0-9 ()-]/g,''),
    eventType: clean(body.eventType,60), eventDate: clean(body.eventDate,80), city: clean(body.city,100),
    guests: clean(body.guests,40), interest: clean(body.interest,100), budget: clean(body.budget,60),
    notes: clean(body.notes,500), referrer: clean(body.referrer,500),
    utmSource: clean(body.utmSource,100), utmMedium: clean(body.utmMedium,100),
    utmCampaign: clean(body.utmCampaign,150), utmTerm: clean(body.utmTerm,150), utmContent: clean(body.utmContent,150)
  };
  const digits = lead.phone.replace(/\D/g,'');
  if (!lead.name || digits.length < 10 || digits.length > 15 || !lead.eventDate || !lead.city || !body.consent || !allowed.eventType.includes(lead.eventType) || !allowed.guests.includes(lead.guests) || !allowed.interest.includes(lead.interest) || !allowed.budget.includes(lead.budget)) return res.status(422).json({error:'Confira os campos obrigatórios e o consentimento.'});
  try {
    await pool.query('CREATE TABLE IF NOT EXISTS aqua_merry_leads (id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), name TEXT NOT NULL, phone TEXT NOT NULL, event_type TEXT NOT NULL, event_date TEXT NOT NULL, city TEXT NOT NULL, guests TEXT NOT NULL, interest TEXT NOT NULL, budget TEXT NOT NULL, notes TEXT, consent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), referrer TEXT, utm_source TEXT, utm_medium TEXT, utm_campaign TEXT, utm_term TEXT, utm_content TEXT)');
    const result = await pool.query('INSERT INTO aqua_merry_leads (name,phone,event_type,event_date,city,guests,interest,budget,notes,referrer,utm_source,utm_medium,utm_campaign,utm_term,utm_content) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id', [lead.name,lead.phone,lead.eventType,lead.eventDate,lead.city,lead.guests,lead.interest,lead.budget,lead.notes||null,lead.referrer||null,lead.utmSource||null,lead.utmMedium||null,lead.utmCampaign||null,lead.utmTerm||null,lead.utmContent||null]);
    const id = String(result.rows[0].id);
    await notifyLead(lead, id);
    return res.status(201).json({ok:true,id});
  } catch (error) { console.error('lead_save_failed', error.code || error.message); return res.status(500).json({error:'Não foi possível registrar agora. Tente novamente em instantes.'}); }
};
