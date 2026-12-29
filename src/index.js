import { createHmac, timingSafeEqual } from 'node:crypto';

const DEFAULT_BASE_URL = 'https://detekpay.com';

export class DetekPayError extends Error {
  constructor(message, { status = 0, data = null } = {}) {
    super(message);
    this.name = 'DetekPayError';
    this.status = status;
    this.data = data;
  }
}

export function verifyWebhookSignature(rawBody, signatureHeader, secret) {
  if (!secret) return false;
  let signature = String(signatureHeader ?? '').trim();
  if (signature.startsWith('sha256=')) signature = signature.slice(7);
  if (!signature) return false;
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ''), 'utf8');
  const expected = createHmac('sha256', String(secret)).update(body).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature.toLowerCase(), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function verifyWebhookSignatureV2(rawBody, timestampHeader, signatureV2Header, secret, options = {}) {
  if (!secret) return false;
  const timestampText = String(timestampHeader ?? '').trim();
  if (!/^\d+$/.test(timestampText)) return false;
  const timestamp = Number(timestampText);
  const tolerance = options.toleranceSeconds ?? 300;
  const now = options.now ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > tolerance) return false;
  let signature = String(signatureV2Header ?? '').trim();
  if (signature.startsWith('sha256=')) signature = signature.slice(7);
  if (!signature) return false;
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ''), 'utf8');
  const expected = createHmac('sha256', String(secret))
    .update(Buffer.from(`${timestampText}.`, 'utf8'))
    .update(body)
    .digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature.toLowerCase(), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function parseWebhook(rawBody, signatureHeader, secret, options = {}) {
  const text = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody ?? '');
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new DetekPayError('Webhook payload is not valid JSON', { status: 400 });
  }
  const meta = {
    eventId: payload?.event_id ?? '',
    timestamp: Number.isFinite(Number(payload?.timestamp)) && payload?.timestamp != null ? Number(payload.timestamp) : null,
  };
  if (payload && payload.is_test) {
    return { type: 'test', ...meta, payload };
  }
  if (!payload || (payload.event !== 'payment.confirmed' && payload.event !== 'payment.expired')) {
    return { type: 'ignored', ...meta, payload };
  }
  const hasV2 = Boolean(String(options.timestampHeader ?? '').trim() || String(options.signatureV2Header ?? '').trim());
  if (secret && hasV2) {
    if (!verifyWebhookSignatureV2(text, options.timestampHeader, options.signatureV2Header, secret, options)) {
      throw new DetekPayError('Invalid webhook signature', { status: 401 });
    }
  } else if (secret && !verifyWebhookSignature(text, signatureHeader, secret)) {
    throw new DetekPayError('Invalid webhook signature', { status: 401 });
  }
  if (payload.event === 'payment.expired') {
    return {
      type: 'payment.expired',
      ...meta,
      invoiceId: payload.invoice_id ?? '',
      amount: payload.amount ?? null,
      payload,
    };
  }
  return {
    type: 'payment.confirmed',
    ...meta,
    invoiceId: payload.invoice_id ?? '',
    amount: payload.amount ?? null,
    paidAt: payload.paid_at ?? '',
    issuer: payload.issuer ?? '',
    shopeeTxId: payload.shopee_tx_id ?? '',
    isLate: Boolean(payload.is_late),
    payload,
  };
}

export class DetekPay {
  constructor(apiKey, { baseUrl = DEFAULT_BASE_URL, fetchImpl = globalThis.fetch, timeoutMs = 30000 } = {}) {
    if (!apiKey) throw new DetekPayError('API key is required');
    if (typeof fetchImpl !== 'function') throw new DetekPayError('fetch is not available; use Node >= 18 or pass fetchImpl');
    this.apiKey = String(apiKey);
    this.baseUrl = String(baseUrl).replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async request(method, path, body = undefined) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response;
    try {
      response = await this.fetchImpl(this.baseUrl + path, {
        method,
        signal: controller.signal,
        headers: {
          'X-API-Key': this.apiKey,
          'Content-Type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      throw new DetekPayError(error?.message || 'Network error', { status: 0 });
    } finally {
      clearTimeout(timer);
    }
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new DetekPayError(data?.error || `HTTP ${response.status}`, { status: response.status, data });
    }
    return data;
  }

  async createInvoice({ amount, webhookUrl } = {}) {
    const value = Math.trunc(Number(amount));
    if (!Number.isFinite(value) || value < 100 || value > 9999901) {
      throw new DetekPayError('amount must be an integer between 100 and 9999901', { status: 400 });
    }
    const data = await this.request('POST', '/api/payments', {
      amount: value,
      webhook_url: webhookUrl || undefined,
    });
    return {
      invoiceId: data.invoice_id,
      amount: data.amount,
      baseAmount: data.base_amount,
      uniqueCode: data.unique_code,
      qris: data.qris,
      expiresAt: data.expires_at,
      webhookSecret: data.webhook_secret,
      raw: data,
    };
  }

  async getPayment(invoiceId) {
    return this.request('GET', `/api/payments/${encodeURIComponent(invoiceId)}`);
  }

  async getStatus(invoiceId) {
    const response = await this.fetchImpl(
      `${this.baseUrl}/api/payments/${encodeURIComponent(invoiceId)}/status`,
      { method: 'GET' },
    ).catch((error) => {
      throw new DetekPayError(error?.message || 'Network error', { status: 0 });
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new DetekPayError(data?.error || `HTTP ${response.status}`, { status: response.status, data });
    }
    return data;
  }

  async keyInfo() {
    return this.request('GET', '/api/key/info');
  }

  async keyInfoText() {
    const response = await this.fetchImpl(this.baseUrl + '/api/key/info?format=text', {
      method: 'GET',
      headers: { 'X-API-Key': this.apiKey },
    });
    const text = await response.text();
    if (!response.ok) {
      throw new DetekPayError(text.trim() || `HTTP ${response.status}`, { status: response.status, data: text });
    }
    return text;
  }

  async merchantStatus() {
    return this.request('GET', '/api/merchant/status');
  }

  async testWebhook(webhookUrl, scenario = 'valid') {
    return this.request('POST', '/api/webhook/test', { webhook_url: webhookUrl, scenario });
  }

  async waitForPaid(invoiceId, { intervalMs = 5000, timeoutMs = 15 * 60 * 1000 } = {}) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const payment = await this.getPayment(invoiceId);
      const status = String(payment?.status ?? '').toLowerCase();
      if (status === 'paid') return payment;
      if (status === 'expired' || status === 'cancelled') {
        throw new DetekPayError(`Invoice ${status}`, { status: 409, data: payment });
      }
      if (Date.now() >= deadline) {
        throw new DetekPayError('Timed out waiting for payment', { status: 408, data: payment });
      }
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }
}

export default DetekPay;
