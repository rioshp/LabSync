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

## Migrasi sesi dan data lama Sprint 4

Gunakan identitas operator dan proyek dev/demo yang telah disetujui. Berhentikan penulisan dari versi lama selama cutover. Siapkan file mapping JSON di luar repo, misalnya:

```json
{
  "defaultAslabUid": "uid-aslab",
  "labs": { "lab-lama": { "aslabUid": "uid-aslab" } },
  "courses": { "praktikum-lama": { "id": "uid-aslab~ppk", "aslabUid": "uid-aslab" } },
  "newCourses": { "uid-aslab~ppk": { "name": "PPK", "code": "PPK" } },
  "classes": {
    "kelas-lama": {
      "aslabUid": "uid-aslab",
      "courseId": "uid-aslab~ppk",
      "labId": "lab-lama",
      "asprakUids": ["uid-asprak"]
    }
  },
  "sessions": { "sesi-lama": { "labId": "lab-lama" } }
}
```

Untuk migrasi opsional, isi `classes.<classId>.asprakUids` bila kelas harus punya Asprak sejak cutover. Field `assistantUid` tidak menambahkan penugasan.

`sessions` memberi mapping eksplisit untuk ruangan sesi aktif yang perlu disesuaikan dengan ruangan kelas. Dokumen tertaut mempertahankan ID sesi. Dokumen historis mempertahankan catatan dan snapshot presensi. Policy global disemai hanya jika belum ada.

```sh
node functions/scripts/migrate-sprint4.cjs plan --project "$GOOGLE_CLOUD_PROJECT" --mapping "$MIGRATION_MAPPING" --manifest "$MIGRATION_MANIFEST"
node functions/scripts/migrate-sprint4.cjs apply --project "$GOOGLE_CLOUD_PROJECT" --manifest "$MIGRATION_MANIFEST"
node functions/scripts/migrate-sprint4.cjs verify --project "$GOOGLE_CLOUD_PROJECT" --manifest "$MIGRATION_MANIFEST"
```

Periksa konflik sebelum `apply`. `MIGRATION_MANIFEST` menunjuk file baru. Simpan file tersebut di tempat terbatas karena memuat snapshot Firestore untuk verifikasi dan rollback. `apply` aman diulang dengan manifest yang sama selama sumber belum berubah.

Setelah hasil verifikasi, uji akses tiga peran pada proyek pengujian yang disetujui. Sebelum membuka kembali penulisan reguler, jalankan `cleanup` untuk menghapus hanya path legacy pada manifest. Jika harus rollback saat cutover, `restore` mengembalikan snapshot lama dan menolak menimpa perubahan yang dibuat setelah migrasi. Keduanya memakai `--project`, `--manifest`, dan `--confirm-project` dengan ID yang sama. Sesuaikan rules dan versi aplikasi bersama rollback.

```sh
node functions/scripts/migrate-sprint4.cjs cleanup --project "$GOOGLE_CLOUD_PROJECT" --manifest "$MIGRATION_MANIFEST" --confirm-project "$GOOGLE_CLOUD_PROJECT"
```

## Data uji Sprint 4

Gunakan Application Default Credentials dan proyek dev/demo yang disetujui. Perintah pertama memeriksa data, perintah kedua membuat fixture yang masih kurang. Seed dapat dijalankan ulang dan mempertahankan dokumen yang sudah ada. Fixture memakai email `aslab1@labsync.test`, `aslab2@labsync.test`, `asprak1` sampai `asprak3`, dan `praktikan1` sampai `praktikan2` pada domain yang sama. File `DEMO_LOGIN_FILE` menyimpan password per email dan bisa dipakai ulang jika proses terputus. Simpan file itu di luar repo.

```sh
node functions/scripts/seed-sprint4.cjs --project "$FIREBASE_DEV_PROJECT_ID"
node functions/scripts/seed-sprint4.cjs --project "$FIREBASE_DEV_PROJECT_ID" --apply --confirm-project "$FIREBASE_DEV_PROJECT_ID" --credentials-file "$DEMO_LOGIN_FILE"
```

Untuk mengganti email seed versi lama dan password pada akun yang sudah ada, tambahkan `--reset-demo-login`. Gunakan path file baru untuk membuat password baru. UID akun dan rujukan kelas tetap sama.

## Alih kelola kelas

Salin perintah dari detail kelas atau beri ID kelas dan UID Aslab secara eksplisit. Periksa cakupan perubahan pada dry-run sebelum menjalankan perintah kedua. Operator dengan akses Admin SDK menjalankan alih kelola kelas, enrollment aktif, sesi terjadwal atau terbuka, dan proyeksinya dalam satu transaksi. Riwayat dipertahankan.

```sh
node functions/scripts/transfer-aslab.cjs --project "$FIREBASE_DEV_PROJECT_ID" --class "$CLASS_ID" --from "$OLD_ASLAB_UID" --to "$NEW_ASLAB_UID"
node functions/scripts/transfer-aslab.cjs --project "$FIREBASE_DEV_PROJECT_ID" --class "$CLASS_ID" --from "$OLD_ASLAB_UID" --to "$NEW_ASLAB_UID" --apply --confirm-project "$FIREBASE_DEV_PROJECT_ID"
```

`npm test --prefix functions` menguji model dan skrip operator dengan data tiruan. `npm run check --prefix functions` memeriksa sintaks CLI.

## Hapus dan buat ulang seed Sprint 4

Hentikan penggunaan akun demo sampai reset selesai. Dry-run menampilkan jumlah akun dan dokumen. Hapus hanya fixture dan data praktik di dua kelas demo. Reset menjaga kebijakan global dan berhenti bila menemukan rujukan master dari kelas lain, peserta di luar seed, atau pembayaran di kelas demo. Bila penghapusan akun Auth terputus, ulangi perintah hapus sebelum membuat seed baru.

```sh
node functions/scripts/delete-sprint4-seed.cjs --project "$FIREBASE_DEV_PROJECT_ID"
node functions/scripts/delete-sprint4-seed.cjs --project "$FIREBASE_DEV_PROJECT_ID" --apply --confirm-project "$FIREBASE_DEV_PROJECT_ID"
node functions/scripts/seed-sprint4.cjs --project "$FIREBASE_DEV_PROJECT_ID" --apply --confirm-project "$FIREBASE_DEV_PROJECT_ID" --credentials-file "$DEMO_LOGIN_FILE"
```

Pakai file login lama untuk mempertahankan password demo atau path baru untuk menghasilkan password baru.

## Uji operasional sesi langsung ke Firebase

Perintah pertama memeriksa akses tiga peran dan menampilkan kesiapan rules serta seed. Setelah rules Branch 3 aktif, perintah kedua bisa menguji transaksi dengan akun demo yang tersedia. Uji transaksi membuat kelas, lab, mata kuliah, dan sesi baru berawalan `s4-qa-` lalu mengarsipkannya saat selesai. Sesi seed lama bisa dibuat ulang secara terpisah dengan skrip reset. File login tetap di luar repo. Untuk proyek uji terpisah, tambahkan `--firebase-config /path/ke/google-services.json` yang cocok dengan `--project`. Waktu listener SDK dilaporkan untuk melihat sinkronisasi dari klien pengujian.

```sh
node tests/firebase.branch3-live.cjs --project "$FIREBASE_DEV_PROJECT_ID" --credentials-file "$DEMO_LOGIN_FILE"
node tests/firebase.branch3-live.cjs --project "$FIREBASE_DEV_PROJECT_ID" --credentials-file "$DEMO_LOGIN_FILE" --apply --confirm-project "$FIREBASE_DEV_PROJECT_ID"
```
