import express from 'express';
import { DetekPay, parseWebhook } from 'detekpay';

const detekpay = new DetekPay(process.env.DETEKPAY_API_KEY);
const app = express();
const orders = new Map();
const seenEventIds = new Set();

app.post('/checkout', express.json(), async (req, res) => {
  const invoice = await detekpay.createInvoice({
    amount: req.body.amount,
    webhookUrl: 'https://toko-kamu.example/webhook/detekpay',
  });
  orders.set(invoice.invoiceId, {
    orderId: req.body.orderId,
    amount: invoice.amount,
    webhookSecret: invoice.webhookSecret,
    paid: false,
  });
  res.json({
    invoiceId: invoice.invoiceId,
    amount: invoice.amount,
    qris: invoice.qris,
    expiresAt: invoice.expiresAt,
  });
});

app.post('/webhook/detekpay', express.raw({ type: 'application/json' }), (req, res) => {
  const payload = JSON.parse(req.body.toString('utf8'));
  const order = orders.get(payload.invoice_id);
  if (!order) return res.status(404).json({ ok: false, error: 'order not found' });

  let event;
  try {
    event = parseWebhook(req.body, req.get('x-detekpay-signature'), order.webhookSecret, {
      timestampHeader: req.get('x-detekpay-timestamp'),
      signatureV2Header: req.get('x-detekpay-signature-v2'),
    });
  } catch (error) {
    return res.status(error.status || 400).json({ ok: false, error: error.message });
  }
  if (event.eventId && seenEventIds.has(event.eventId)) return res.json({ ok: true });
  if (event.eventId) seenEventIds.add(event.eventId);
  if (event.type !== 'payment.confirmed') return res.json({ ok: true });
  if (event.amount !== order.amount) return res.status(409).json({ ok: false, error: 'amount mismatch' });
  if (!order.paid) {
    order.paid = true;
    console.log('Pembayaran terkonfirmasi untuk order', order.orderId, 'via', event.issuer || '-');
  }
  res.json({ ok: true });
});

app.listen(3000, () => console.log('Listening on :3000'));
