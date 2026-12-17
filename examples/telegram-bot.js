import { DetekPay } from 'detekpay';

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const detekpay = new DetekPay(process.env.DETEKPAY_API_KEY);
const pending = new Map();

async function tg(method, body) {
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

async function handleBuy(chatId, amount) {
  const invoice = await detekpay.createInvoice({ amount });
  pending.set(invoice.invoiceId, { chatId, amount: invoice.amount });
  await tg('sendMessage', {
    chat_id: chatId,
    text: `Total bayar: Rp${invoice.amount.toLocaleString('id-ID')}\n\nBayar pakai QRIS berikut (berlaku s.d. ${invoice.expiresAt}):\n${invoice.qris}\n\nPembayaran terdeteksi otomatis, tidak perlu kirim bukti transfer.`,
  });
  detekpay
    .waitForPaid(invoice.invoiceId)
    .then(() => tg('sendMessage', { chat_id: chatId, text: 'Pembayaran terkonfirmasi. Terima kasih!' }))
    .catch((error) => tg('sendMessage', { chat_id: chatId, text: `Invoice berakhir: ${error.message}` }));
}

let offset = 0;
for (;;) {
  const updates = await tg('getUpdates', { offset, timeout: 30 });
  for (const update of updates.result ?? []) {
    offset = update.update_id + 1;
    const message = update.message;
    if (message?.text === '/beli') {
      await handleBuy(message.chat.id, 15000);
    }
  }
}
