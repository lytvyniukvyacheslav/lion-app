import { createHash, timingSafeEqual } from 'node:crypto';
import { allowRequest, readObject, refundStarsPayment } from './index.js';

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const REFUND_ADMIN_SECRET = process.env.REFUND_ADMIN_SECRET || '';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function getSecret(request) {
  const auth = request.headers.get('authorization') || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();

  const headerSecret = request.headers.get('x-refund-admin-secret');
  if (headerSecret) return headerSecret.trim();

  return '';
}

async function handler(request) {
  if (request.method !== 'POST') {
    return json({ ok: false, error: 'METHOD_NOT_ALLOWED' }, 405);
  }

  if (!BOT_TOKEN) {
    return json({ ok: false, error: 'TELEGRAM_BOT_TOKEN_NOT_CONFIGURED' }, 500);
  }

  if (!REFUND_ADMIN_SECRET) {
    return json({ ok: false, error: 'REFUND_ADMIN_SECRET_NOT_CONFIGURED' }, 500);
  }

  try {
    const body = await readObject(request);
    const secret = getSecret(request) || (typeof body.secret === 'string' ? body.secret : '');
    const digest = value => createHash('sha256').update(value).digest();
    if (!secret || !timingSafeEqual(digest(secret), digest(REFUND_ADMIN_SECRET))) {
      return json({ok:false,error:'UNAUTHORIZED'},401);
    }
    if (!await allowRequest('refund', 5)) return json({ok:false,error:'RATE_LIMIT'},429);
    const result = await refundStarsPayment(body.user_id, body.telegram_payment_charge_id);
    if (result.error) return json({ok:false,error:result.error},409);
    return json(result);
  } catch (error) {
    if (error.message === 'BODY_LIMIT') return json({ok:false,error:'BODY_LIMIT'},413);
    if (error.message === 'INVALID_JSON') return json({ok:false,error:'INVALID_JSON'},400);
    console.error('Refund failed');
    return json({ok:false,error:'REFUND_REQUEST_FAILED'},500);
  }
}

export default { fetch: handler };
