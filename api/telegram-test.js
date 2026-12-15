const crypto = require('crypto');

function safeEqual(left, right) {
  const a = Buffer.from(left || '');
  const b = Buffer.from(right || '');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Método não permitido.' });
  }

  const expected = process.env.LEADS_ADMIN_TOKEN || '';
  const authorization = req.headers.authorization || '';
  const supplied = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  if (!expected || !safeEqual(supplied, expected)) {
    return res.status(401).json({ error: 'Acesso não autorizado.' });
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    return res.status(503).json({ error: 'Configure TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID na Vercel.' });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: 'Teste Aqua Merry: notificações do bot estão conectadas.',
        disable_web_page_preview: true
      }),
      signal: controller.signal
    });
    if (!response.ok) {
      console.error('telegram_test_failed', 'provider_http_' + response.status);
      return res.status(502).json({ error: 'O Telegram não confirmou o envio. Confira se você iniciou uma conversa com o bot e se o chat ID está correto.' });
    }
    return res.status(200).json({ ok: true, message: 'Mensagem de teste enviada. Confira seu Telegram.' });
  } catch (error) {
    console.error('telegram_test_failed', error?.name || 'network_error');
    return res.status(502).json({ error: 'Não foi possível alcançar o Telegram agora.' });
  } finally {
    clearTimeout(timer);
  }
};
