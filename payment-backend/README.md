# LabSync Payment Backend (Midtrans Sandbox)

Layanan backend ringan untuk menangani pembayaran denda keterlambatan praktikum **LabSync** melalui **Midtrans Sandbox** dengan arsitektur `Client (React Native) → Backend → Midtrans Sandbox → Webhook → Firestore (Admin SDK) → Expo Push Notification`.

## Endpoint

| Method | Path | Autentikasi | Fungsi |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Publik | Cek status layanan & mode (`sandbox` / `production`) |
| `POST` | `/api/payments/create` | `Bearer <Firebase ID Token>` | Membuat transaksi Midtrans Snap Sandbox, menyimpan `payments/{orderId}`, dan memperbarui `fines/{fineId}` menjadi `pending` |
| `POST` | `/api/payments/midtrans/webhook` | Verifikasi `signature_key` SHA-512 Midtrans | Memverifikasi callback Midtrans, memperbarui `payments` & `fines` secara atomik tanpa mengubah `attendances`, lalu mengirim push notification |
| `GET` | `/api/payments/:orderId/status` | `Bearer <Firebase ID Token>` | Sinkronisasi status transaksi ke Midtrans Core Status API sebagai fallback bila webhook tertunda |

## Environment Variables

Salin `.env.example` menjadi `.env` (jangan pernah commit `.env`):

- `MIDTRANS_SERVER_KEY` — Server Key dari Midtrans Sandbox Dashboard (`SB-Mid-server-...`)
- `MIDTRANS_IS_PRODUCTION` — `false` untuk Sandbox
- `FIREBASE_SERVICE_ACCOUNT_JSON` — isi JSON service account Firebase Admin (disarankan untuk Vercel), **atau** gunakan `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, dan `FIREBASE_PRIVATE_KEY`

## Deploy ke Vercel (Gratis & Disarankan)

1. Import repositori `LabSync` di dashboard Vercel dan atur **Root Directory** ke `payment-backend`.
2. Tambahkan environment variable `MIDTRANS_SERVER_KEY`, `MIDTRANS_IS_PRODUCTION=false`, dan `FIREBASE_SERVICE_ACCOUNT_JSON`.
3. Deploy untuk mendapatkan URL HTTPS publik (mis. `https://labsync-payment.vercel.app`).
4. Pada aplikasi mobile `LabSync/.env`, isi:
   ```env
   EXPO_PUBLIC_PAYMENT_API_URL=https://labsync-payment.vercel.app
   ```
5. Pada **Midtrans Sandbox Dashboard → Settings → Configuration → Payment Notification URL**, isi:
   ```text
   https://labsync-payment.vercel.app/api/payments/midtrans/webhook
   ```

## Menjalankan Lokal (dengan ngrok / Cloudflare Tunnel)

```bash
cd payment-backend
npm install
npm start
```

Untuk verifikasi lokal:

```bash
npm run check --prefix payment-backend
npm test --prefix payment-backend
```
