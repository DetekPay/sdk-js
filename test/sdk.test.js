import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { DetekPay, DetekPayError, parseWebhook, verifyWebhookSignature, verifyWebhookSignatureV2 } from '../src/index.js';

test('createInvoice sends X-API-Key and maps response', async () => {
  let seen;
  const fetchImpl = async (url, options) => {
    seen = { url, options };
    return {
      ok: true,
      status: 200,
      json: async () => ({
        invoice_id: 'inv_123',
        amount: 15022,
        base_amount: 15000,
        unique_code: 22,
        qris: '000201010212',
        expires_at: '2026-12-17T17:00:00+07:00',
        webhook_secret: 'secret-abc',
      }),
    };
  };
  const client = new DetekPay('dp_test', { fetchImpl });
  const invoice = await client.createInvoice({ amount: 15000, webhookUrl: 'https://example.com/hook' });
  assert.equal(seen.url, 'https://detekpay.com/api/payments');
  assert.equal(seen.options.headers['X-API-Key'], 'dp_test');
  assert.deepEqual(JSON.parse(seen.options.body), { amount: 15000, webhook_url: 'https://example.com/hook' });
  assert.equal(invoice.invoiceId, 'inv_123');
  assert.equal(invoice.amount, 15022);
  assert.equal(invoice.webhookSecret, 'secret-abc');
});

test('createInvoice rejects out-of-range amount', async () => {
  const client = new DetekPay('dp_test', { fetchImpl: async () => { throw new Error('should not run'); } });
  await assert.rejects(() => client.createInvoice({ amount: 99 }), DetekPayError);
  await assert.rejects(() => client.createInvoice({ amount: 10000000 }), DetekPayError);
});

test('API error surfaces server message', async () => {
  const client = new DetekPay('dp_bad', {
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ error: 'invalid api key' }) }),
  });
  await assert.rejects(() => client.keyInfo(), (error) => error.status === 401 && error.message === 'invalid api key');
});

test('verifyWebhookSignature accepts valid and rejects tampered', () => {
  const body = JSON.stringify({ event: 'payment.confirmed', invoice_id: 'inv_1', amount: 15022 });
  const signature = createHmac('sha256', 'secret-abc').update(body).digest('hex');
  assert.equal(verifyWebhookSignature(body, signature, 'secret-abc'), true);
  assert.equal(verifyWebhookSignature(body, `sha256=${signature}`, 'secret-abc'), true);
  assert.equal(verifyWebhookSignature(body.replace('15022', '100'), signature, 'secret-abc'), false);
  assert.equal(verifyWebhookSignature(body, signature, 'wrong'), false);
});

test('parseWebhook returns confirmed event and throws on bad signature', () => {
  const body = JSON.stringify({
    event: 'payment.confirmed',
    invoice_id: 'inv_1',
    amount: 15022,
    paid_at: '2026-12-17T16:00:00+07:00',
    issuer: 'DANA',
    is_late: false,
  });
  const signature = createHmac('sha256', 'secret-abc').update(body).digest('hex');
  const event = parseWebhook(body, signature, 'secret-abc');
  assert.equal(event.type, 'payment.confirmed');
  assert.equal(event.invoiceId, 'inv_1');
  assert.equal(event.issuer, 'DANA');
  assert.throws(() => parseWebhook(body, 'deadbeef', 'secret-abc'), DetekPayError);
  assert.equal(parseWebhook(JSON.stringify({ is_test: true }), '', 'secret-abc').type, 'test');
});

test('webhook v2 anti-replay, anti-downgrade, expired', () => {
  const now = 1767000000;
  const body = JSON.stringify({ event: 'payment.confirmed', event_id: 'evt_1', timestamp: now, invoice_id: 'inv_1', amount: 15022, issuer: 'DANA' });
  const sigV1 = createHmac('sha256', 'secret-abc').update(body).digest('hex');
  const sigV2 = createHmac('sha256', 'secret-abc').update(`${now}.${body}`).digest('hex');
  assert.equal(verifyWebhookSignatureV2(body, String(now), sigV2, 'secret-abc', { now }), true);
  assert.equal(verifyWebhookSignatureV2(body, String(now), `sha256=${sigV2}`, 'secret-abc', { now }), true);
  assert.equal(verifyWebhookSignatureV2(body, String(now - 301), sigV2, 'secret-abc', { now }), false);
  assert.equal(verifyWebhookSignatureV2(body, String(now), 'deadbeef', 'secret-abc', { now }), false);
  const event = parseWebhook(body, sigV1, 'secret-abc', { timestampHeader: String(now), signatureV2Header: sigV2, now });
  assert.equal(event.eventId, 'evt_1');
  assert.equal(event.timestamp, now);
  assert.throws(() => parseWebhook(body, sigV1, 'secret-abc', { timestampHeader: String(now), signatureV2Header: 'deadbeef', now }), DetekPayError);
  assert.equal(parseWebhook(body, sigV1, 'secret-abc').type, 'payment.confirmed');
  const expiredBody = JSON.stringify({ event: 'payment.expired', event_id: 'evt_2', timestamp: now, invoice_id: 'inv_2', amount: 10000 });
  const expiredSig = createHmac('sha256', 'secret-abc').update(`${now}.${expiredBody}`).digest('hex');
  const expired = parseWebhook(expiredBody, '', 'secret-abc', { timestampHeader: String(now), signatureV2Header: expiredSig, now });
  assert.equal(expired.type, 'payment.expired');
  assert.equal(expired.eventId, 'evt_2');
});
