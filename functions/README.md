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

`npm test --prefix functions` menguji model dan migrasi dengan data tiruan. `npm run check --prefix functions` memeriksa sintaks CLI.
