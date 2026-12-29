# detekpay

SDK JavaScript resmi [DetekPay](https://detekpay.com) — terima pembayaran QRIS otomatis di website dan bot custom kamu, tanpa cek mutasi manual.

DetekPay adalah tool pembayaran QRIS non-custodial: pembeli membayar ke QRIS merchant kamu sendiri (GoPay Merchant atau Shopee Partner), pembayaran terkonfirmasi lewat webhook terverifikasi HMAC-SHA256, dan dana langsung masuk ke merchant kamu.

## Instalasi

```bash
npm install detekpay
```

Butuh Node.js >= 18. API key (`dp_...`) dibuat di dashboard DetekPay; API key live memerlukan lisensi aktif dan merchant terhubung.

## Buat invoice

```js
import { DetekPay } from 'detekpay';

const detekpay = new DetekPay(process.env.DETEKPAY_API_KEY);

const invoice = await detekpay.createInvoice({
  amount: 15000,
  webhookUrl: 'https://website-kamu.example/webhook/detekpay',
});

console.log(invoice.invoiceId); // id invoice DetekPay
console.log(invoice.amount);    // total yang dibayar pembeli (termasuk kode unik)
console.log(invoice.qris);      // string QRIS dinamis, render jadi QR code
console.log(invoice.expiresAt); // waktu kedaluwarsa invoice
```

Nominal dasar yang didukung: Rp100 – Rp9.999.901. Total yang dibayar pembeli tidak pernah melebihi Rp10.000.000. Simpan `invoice.webhookSecret` bersama order kamu — secret itu dipakai memverifikasi webhook invoice tersebut.

## Terima webhook

DetekPay mengirim `POST` JSON ke `webhookUrl` saat pembayaran terkonfirmasi atau invoice kedaluwarsa (`payment.expired`, bila diaktifkan), dengan header `X-DetekPay-Signature` (HMAC-SHA256 dari body mentah) dan header anti-replay `X-DetekPay-Event-Id`, `X-DetekPay-Timestamp`, `X-DetekPay-Signature-V2` (HMAC-SHA256 dari `timestamp + "." + body`), memakai `webhook_secret` invoice. Verifikasi selalu memakai body mentah persis seperti diterima. Payload membawa `event_id` dan `timestamp`; simpan `event_id` yang sudah diproses untuk dedup pengiriman ulang.

```js
import { parseWebhook } from 'detekpay';

// rawBody: Buffer/string body mentah; signature: header x-detekpay-signature
const event = parseWebhook(rawBody, signature, order.webhookSecret, {
  timestampHeader: req.get('x-detekpay-timestamp'),
  signatureV2Header: req.get('x-detekpay-signature-v2'),
});

if (event.type === 'payment.confirmed') {
  // cocokkan event.amount dengan total invoice yang kamu simpan,
  // lalu tandai order terbayar (idempoten: webhook bisa terkirim ulang)
}
```

Contoh lengkap Express ada di `examples/express-webhook.js`. Endpoint webhook wajib HTTPS publik.

## Cek status & polling

```js
const payment = await detekpay.getPayment(invoice.invoiceId); // status: Pending/Paid/Expired/Cancelled
const paid = await detekpay.waitForPaid(invoice.invoiceId);   // polling sampai Paid (untuk bot tanpa webhook)
```

## Lainnya

```js
await detekpay.keyInfo();         // info API key & tier
await detekpay.keyInfoText();     // info API key format teks berbingkai (siap tampil di terminal)
await detekpay.merchantStatus();  // status koneksi merchant
await detekpay.testWebhook(url);  // kirim webhook uji ke endpoint kamu
```

Contoh bot Telegram (tanpa dependency tambahan) ada di `examples/telegram-bot.js`.

## Lisensi

MIT

## Info API key & sisa lisensi

`keyInfo()` mengembalikan `provider`, `tier`, `client_id`, plus `tier_expires_at`, `days_left`, dan `tier_expires_text` (mis. `"Expires in 90 days"`). Endpoint ini tetap bisa dibaca walau lisensi sudah berakhir — tier menjadi `basic` dan `days_left` negatif dengan teks `"Expired N days ago"`.

Untuk tampilan terminal yang rapi, pakai format teks berbingkai:

```bash
curl -s "https://detekpay.com/api/key/info?format=text" -H "X-API-Key: dp_xxxx"
```

```
┌─ DetekPay API Key ────────────────┐
│ Client   : toko_123               │
│ Provider : Shopee                 │
│ Tier     : PRO                    │
│ Expires  : 01 Dec 2027, 15:03 WIB │
│          : Expires in 345 days    │
└───────────────────────────────────┘
```
