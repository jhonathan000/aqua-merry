const { Pool } = require('pg');
const crypto = require('crypto');
const pool = global.__aquaMerryPool || new Pool({ connectionString: process.env.POSTGRES_URL || process.env.DATABASE_URL_POOLED || process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 2, idleTimeoutMillis: 10000, connectionTimeoutMillis: 8000 });
global.__aquaMerryPool = pool;
function authorized(req) { const expected = process.env.LEADS_ADMIN_TOKEN || ''; const supplied = (req.headers.authorization || '').replace(/^Bearer\s+/i, ''); if (!expected || !supplied) return false; const a = Buffer.from(expected), b = Buffer.from(supplied); return a.length === b.length && crypto.timingSafeEqual(a, b); }
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, private'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY');
  if (!authorized(req)) return res.status(401).json({ error: 'Acesso não autorizado.' });
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Método não permitido.' }); }
  const search = typeof req.query?.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const limit = Math.min(Math.max(parseInt(req.query?.limit, 10) || 200, 1), 500);
  try {
    const values = []; let where = '';
    if (search) { values.push('%' + search + '%'); where = 'WHERE name ILIKE $1 OR phone ILIKE $1 OR city ILIKE $1 OR event_type ILIKE $1 OR utm_campaign ILIKE $1'; }
    values.push(limit);
    const result = await pool.query('SELECT id, created_at, name, phone, event_type, event_date, city, guests, interest, budget, notes, referrer, utm_source, utm_medium, utm_campaign FROM aqua_merry_leads ' + where + ' ORDER BY created_at DESC LIMIT $' + values.length, values);
    return res.status(200).json({ leads: result.rows, count: result.rowCount });
  } catch (error) { console.error('lead_admin_read_failed', error.code || error.message); return res.status(500).json({ error: 'Não foi possível carregar os leads.' }); }
};
