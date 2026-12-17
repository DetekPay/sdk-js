import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { DetekPay, DetekPayError, parseWebhook, verifyWebhookSignature } from '../src/index.js';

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
