# Administrasi LabSync

Aplikasi memakai Firebase Authentication dan Firestore Spark. Model sentimen di `ai/` berjalan di perangkat.

## Menyiapkan akun Aslab dan Asprak

Buat identitas di Firebase Authentication dan verifikasi email. Gunakan Application Default Credentials dan project ID yang telah diperiksa. Jalankan dari `LabSync/`.

```sh
npm ci --prefix functions
export GOOGLE_CLOUD_PROJECT="$FIREBASE_DEV_PROJECT_ID"
node functions/scripts/profile.cjs provisionAslab "$ASLAB_UID" "Nama Aslab"
node functions/scripts/profile.cjs provisionAssistant "$ASPRAK_UID" "Nama Asprak"
node functions/scripts/profile.cjs syncEmails
```

CLI menyimpan email Auth dalam huruf kecil. Backfill dapat diulang dan hanya mengisi email staf yang kosong. Konversi praktikan ditolak bila akun sudah punya catatan akademik. Untuk mengubah status profil, jalankan `profile.cjs setAccountStatus <uid> <disabled|active>`.

## Data uji demo

Gunakan Application Default Credentials pada proyek Firebase khusus dev/demo. Perintah pertama memeriksa data. Perintah kedua membuat akun dan fixture yang masih kurang. Pengulangan seed mempertahankan data yang sudah ada.

| Peran     | Email demo                                                             |
| --------- | ---------------------------------------------------------------------- |
| Aslab     | `aslab@labsync.test`                                                   |
| Asprak    | `asprak1@labsync.test`, `asprak2@labsync.test`, `asprak3@labsync.test` |
| Praktikan | `mhs1@labsync.test`, `mhs2@labsync.test`, `mhs3@labsync.test`          |

Password bersama adalah `LabSync!`. Asprak 1 dan 2 serta Praktikan 1 berada di PPK C1. Asprak 3 serta Praktikan 2 dan 3 berada di PPK C2.

```sh
node functions/scripts/seed-demo.cjs --project "$FIREBASE_DEV_PROJECT_ID"
node functions/scripts/seed-demo.cjs --project "$FIREBASE_DEV_PROJECT_ID" --apply --confirm-project "$FIREBASE_DEV_PROJECT_ID"
```

Tambahkan `--credentials-file "$DEMO_LOGIN_FILE"` jika perlu menyimpan login. Pakai path baru untuk membuat file login dengan konfigurasi ini. File yang sudah ada harus memuat satu password yang sama untuk ketujuh email. Untuk memulihkan email dan password akun demo versi ini, jalankan seed dengan `--reset-demo-login`.

## Alih kelola kelas

Salin perintah dari detail kelas atau beri ID kelas dan UID Aslab secara eksplisit. Periksa cakupan perubahan pada dry-run sebelum menjalankan perintah kedua. Operator dengan akses Admin SDK menjalankan alih kelola kelas, enrollment aktif, sesi terjadwal atau terbuka, dan proyeksinya dalam satu transaksi. Riwayat dipertahankan.

```sh
node functions/scripts/transfer-aslab.cjs --project "$FIREBASE_DEV_PROJECT_ID" --class "$CLASS_ID" --from "$OLD_ASLAB_UID" --to "$NEW_ASLAB_UID"
node functions/scripts/transfer-aslab.cjs --project "$FIREBASE_DEV_PROJECT_ID" --class "$CLASS_ID" --from "$OLD_ASLAB_UID" --to "$NEW_ASLAB_UID" --apply --confirm-project "$FIREBASE_DEV_PROJECT_ID"
```

`npm test --prefix functions` menguji model dan skrip operator dengan data tiruan. `npm run check --prefix functions` memeriksa sintaks CLI.

## Mulai ulang proyek demo

Gunakan proyek dev/demo yang kosong atau lakukan reset pada proyek yang sudah disetujui. Hentikan aktivitas di aplikasi sebelum reset. Perintah berikut menghapus dokumen dan subkoleksi di database Firestore default. Periksa ID proyek pada prompt sebelum menyetujui penghapusan.

```sh
firebase firestore:delete --all-collections --project "$FIREBASE_DEV_PROJECT_ID"
```

Kelola akun lama secara terpisah di Firebase Authentication sesuai cakupan reset. Akun lama yang memakai alamat demo harus dihapus dari Auth sebelum alamatnya dipakai seeder. Jika ada akun yang dipertahankan, identitas Auth masih bisa masuk tetapi profil aplikasi perlu dibuat kembali. Provisioning staf dijelaskan di bagian profil akun di atas.

Setelah pembersihan, tunggu indeks siap. Jalankan dry-run dan perintah seed dari bagian [Data uji demo](#data-uji-demo), lalu uji akses tiga peran dengan perintah live di bawah.

## Reset fixture demo

Hentikan penggunaan akun demo sampai reset selesai. Dry-run menampilkan jumlah akun dan dokumen. Reset menghapus fixture dan data praktik di dua kelas demo serta menjaga kebijakan global. Proses berhenti bila kelas lain memakai master demo, ada peserta di luar seed, atau kelas demo memiliki pembayaran. Bila penghapusan akun Auth terputus, ulangi perintah reset sebelum seed ulang.

```sh
node functions/scripts/reset-demo.cjs --project "$FIREBASE_DEV_PROJECT_ID"
node functions/scripts/reset-demo.cjs --project "$FIREBASE_DEV_PROJECT_ID" --apply --confirm-project "$FIREBASE_DEV_PROJECT_ID"
node functions/scripts/seed-demo.cjs --project "$FIREBASE_DEV_PROJECT_ID" --apply --confirm-project "$FIREBASE_DEV_PROJECT_ID"
```

## Uji operasional sesi langsung ke Firebase

Perintah pertama memeriksa akses tiga peran dan menampilkan kesiapan rules serta seed. Setelah rules operasional sesi aktif, perintah kedua bisa menguji transaksi dengan akun demo yang tersedia. Uji transaksi membuat kelas, lab, mata kuliah, dan sesi baru berawalan `session-qa-` lalu mengarsipkannya saat selesai. Sesi seed lama bisa dibuat ulang secara terpisah dengan skrip reset. File login tetap di luar repo. Untuk proyek uji terpisah, tambahkan `--firebase-config /path/ke/google-services.json` yang cocok dengan `--project`. Jika seed memakai file login khusus, tambahkan `--credentials-file "$DEMO_LOGIN_FILE"`. Waktu listener SDK dilaporkan untuk melihat sinkronisasi dari klien pengujian.

```sh
node tests/firebase.sessions-live.cjs --project "$FIREBASE_DEV_PROJECT_ID"
node tests/firebase.sessions-live.cjs --project "$FIREBASE_DEV_PROJECT_ID" --apply --confirm-project "$FIREBASE_DEV_PROJECT_ID"
```
