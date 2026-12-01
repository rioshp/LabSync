# Panduan agen LabSync

LabSync adalah MVP mobile untuk kelas praktikum, jadwal sesi, presensi, izin, dan ulasan. Repo aplikasi ada di `LabSync/` bila workspace dibuka dari folder induk. Jalankan perintah dari root repo ini. Aplikasi memakai Expo Router, React Native + TypeScript, Firebase Auth, dan Firestore paket Spark. Layar membaca data melalui listener dan menulis langsung ke Firestore melalui transaksi. Analisis sentimen berjalan di perangkat.

[README.md](README.md) memuat setup, konfigurasi Google, dan langkah demo. Spesifikasi awal ada di `../Project.md` bila tersedia di workspace. Untuk perilaku yang sudah berjalan, rujuk layar, transaksi, rules, dan tes di repo ini. Aslab mengelola data master. Satu **Kelas Praktikum** merujuk ke mata kuliah dan ruangan lab.

## Peta struktur

| Area | Mulai dari |
| --- | --- |
| Login, registrasi, verifikasi, dan lengkapi profil | `src/app/index.tsx`, `src/app/register.tsx`, `src/hooks/useAuth.ts`, `src/components/account-setup.tsx` |
| Sesi akun dan akses rute | `src/app/_layout.tsx` mengatur akses masuk dan rute detail. `src/app/(tabs)/_layout.tsx` mengatur tab per peran |
| Profil dan metode masuk | `src/app/(tabs)/profil.tsx`, `src/lib/auth.ts`, `src/lib/profile.ts` |
| Jadwal, kelas, peserta, dan detail sesi asisten | `src/features/academic/` berisi `schedule.tsx`, `assistant-practicum.tsx`, dan `assistant-session.tsx`. Hook dan listener ada di `useAcademic.ts` dan `listeners.ts` dalam folder akademik |
| Pengelolaan Aslab dan CSV | `src/features/aslab/` memuat halaman Lab & Kelas, form, detail, dan staging tiga impor. Mutasi memakai `classes.ts`, `courses.ts`, `labs.ts`, `roster.ts`, dan `staff.ts` |
| Detail dan riwayat praktikan, formulir izin dan ulasan, serta daftar izin asisten | `src/features/participation/student.tsx`, `assistant-permits.tsx`, dan `data.ts` dalam folder partisipasi |
| Mutasi dan validasi | `src/lib/mutations.ts` menghubungkan UI ke `classes.ts`, `sessions.ts`, `roster.ts`, `participation.ts`, dan `reviews.ts`. Gunakan validator bersama di `firestore-input.ts` |
| Laboratorium, peta, dan lokasi perangkat | `src/lib/labs.ts`, `src/lib/location.ts`, serta `src/features/labs/`. `map-scene.native.tsx` memakai MapLibre + OpenFreeMap; fallback web ada di `map-scene.tsx` |
| Presensi lokasi | `src/features/participation/student-check-in.tsx`, rute `praktikan/check-in`, dan transaksi `src/lib/participation.ts` |
| Firebase dan native config | `src/lib/firebase.ts`, `firestore.rules`, `firestore.indexes.json`, `firebase.json`, `app.json`, `app.config.ts`, `plugins/`, dan `eas.json` |
| Model sentimen dan administrasi akun | `functions/ai/` dipakai oleh aplikasi. `functions/scripts/profile.cjs` adalah CLI operator. Cara menyiapkan akun asisten ada di [functions/README.md](functions/README.md) |

Komponen umum ada di `src/components/`, tema di `src/constants/theme.ts`, dan gaya layar akademik di file `.styles.ts` di samping komponennya. Pakai komponen dan pola yang sudah ada. Simpan validasi penulisan di modul mutasi, dan beri komentar singkat untuk alasan yang sulit ditebak, misalnya kenapa dua dokumen harus ditulis dalam satu transaksi.

## Alur pengguna

- **Masuk dan profil.** Email/password melalui verifikasi email. Login Google membuat identitas Auth pada login pertama. Akun terverifikasi tanpa `users/{uid}` masuk ke **Lengkapi profil**. Profil Firestore aktif yang dikonfirmasi server membuka aplikasi. Linking Google dan password mempertahankan UID, termasuk saat pengguna perlu membuktikan kepemilikan akun dengan password lama. Praktikan melengkapi profil sendiri dan operator menyiapkan peran Aslab dan Asprak.
- **Aslab.** Dashboard, Lab & Kelas, Peta, dan Profil dijaga berdasarkan role `aslab`. Lab & Kelas menyediakan pengelolaan master, kebijakan presensi, penugasan dan perpindahan peserta, serta tiga impor CSV. Alih kelola kelas menggunakan CLI operator yang dijelaskan di [functions/README.md](functions/README.md).
- **Asprak.** Nilai role tetap `asisten`. Tab **Praktikum** menampilkan kelas yang ditugaskan lewat `asprakUids` dan roster read-only. Asprak mengoperasikan sesi, melihat rekap dan ringkasan ulasan, serta memutuskan izin kelas yang ditugaskan.
- **Praktikan.** **Jadwal Saya** bersumber dari keanggotaan aktif. Detail sesi membuka halaman khusus presensi lokasi (`praktikan/check-in`) saat sesi dibuka atau izin saat terjadwal atau dibuka, sesuai status catatan. Izin menunggu atau disetujui menghalangi presensi. **Kelas Saya** (`praktikan/kelas`) menampilkan daftar kelas aktif (`X Hadir · Y Izin`) beserta kelas terdahulu; memilih kelas membuka **Rekap Kehadiran Kelas** (`praktikan/kelas-detail`) yang hanya menampilkan kartu sesi dengan catatan hadir atau izin (memakai snapshot yang disimpan pada catatan). Praktikan yang hadir dapat mengirim satu ulasan selama sesi sudah dibuka atau selesai dan membaca teks ulasan miliknya. Asisten melihat jumlah per label untuk sesi miliknya.

## Kontrak yang perlu dijaga

- `users/{uid}` menentukan peran dan status akun. `studentKeys/{nim}` menjaga NIM unik lewat transaksi profil. Pembatasan rute membantu navigasi, dan Security Rules menentukan akses data.
- `classes/{classId}` menyimpan `aslabUid`, maksimal dua UID Asprak aktif pada `asprakUids`, serta referensi `courseId` dan `labId`. `assistantUid` adalah snapshot immutable. Penugasan Asprak hanya berasal dari `asprakUids`.
- Sesi disimpan di root `sessions/{sessionId}` dan daftar sesi memfilter `classId`. Perubahan jadwal/status memperbarui proyeksi tipis `labSchedules/{sessionId}` secara atomik. Penghitung sesi kelas dan izin diperbarui bersama perubahan yang memengaruhinya. Simpan waktu sebagai `Timestamp` dan pakai zona IANA kelas melalui `src/features/academic/time.ts`.
- Presensi sah dan persetujuan izin aktif memperbarui `sessions.recap` bersama catatan sumber. Tutup sesi menyimpan snapshot `presentCount`, `lateCount`, dan `excusedCount`. Keputusan izin sesudah tutup masih bisa dicatat dan snapshot saat tutup tetap sama. Seed Sprint 4 membuat sesi dengan penghitung rekap awal. Untuk mengulang data demo, gunakan skrip hapus dan seed di panduan operator.
- Keanggotaan memakai ID `{classId}~{uid}`. Presensi, izin, ulasan dan fine memakai `{sessionId}~{uid}`. Pertahankan query pemilik untuk riwayat. Presensi dan fine positif saat terlambat ditulis dalam satu transaksi, sedangkan update status pembayaran hanya melalui backend terverifikasi.
- Lab menyimpan data ruangan fisik dan dikelola oleh Aslab pemilik. Semua pengguna aktif dapat membaca lab dan `settings/practicumPolicy`. Aslab mengubah radius global 10–100 m, batas toleransi, dan nominal denda. Catatan hadir menyimpan snapshot kebijakan efektif.
- Check-in mengambil lokasi baru di UI, lalu transaksi membaca lab/sesi dan menghitung ulang jarak. Rules menghitung jarak koordinat kembali dengan `LatLng.distance`. Jangan memercayai `distanceMeters` atau radius dari parameter. Sampel maksimal 15 detik di aplikasi, accuracy positif maksimal 30 m. Izin ketidakhadiran tidak membutuhkan GPS. Koordinat baru disimpan pada catatan hadir, tidak dipublikasikan ke peta.
- Peta native memakai MapLibre dan style Positron OpenFreeMap dari `src/features/labs/map-style.ts`, tanpa API key Maps atau billing Google. Plugin MapLibre ada di `app.config.ts`. Pemilih lokasi meminta GPS saat dibuka dan memusatkan sekali ke posisi sekarang (atau titik lab saat edit); setelah itu gestur pengguna tidak boleh ditimpa pembaruan GPS. Pin dan lingkaran pemilih tetap di tengah; ukuran lingkaran dihitung dari meter per titik Web Mercator dan zoom kamera. Zoom hanya disesuaikan saat masuk/recenter dengan konteks minimal radius 50 m; mengubah field radius tidak mengubah kamera. Radius visual mengikuti kebijakan global bila sudah tersedia. Koordinat mengikuti akhir pergeseran kamera, tanpa mengirim fokus balik pada setiap perubahan titik. Scroll panel dinonaktifkan selama sentuhan peta; teks kontrol tidak boleh berubah tinggi saat gestur. Android memakai texture view agar peta tampil dalam modal. Pertahankan atribusi peta. Koordinat MapLibre/GeoJSON berurutan `[longitude, latitude]`; konversi dan poligon radius meter ada di `map-geometry.ts`. Development build harus memuat modul MapLibre. Sesi lama tanpa lab tetap terbaca tetapi tidak boleh dibuka sebelum lab disiapkan.
- Ulasan dan `reviewSummaries/{sessionId}` ditulis dalam satu transaksi. Aplikasi mengirim label model beserta statusnya. Rules menjaga identitas, nilai label, dan penghitung. Teks tetap tersimpan bila model gagal. Izin diputuskan secara manual.

## Cara menambah atau mengubah fitur

| Perubahan | Jalur kerja |
| --- | --- |
| Tambah layar atau tab | Buat rute tipis di `src/app/` dan simpan implementasi di area fitur yang sesuai. Tambahkan tab di layout `(tabs)`, atau detail di stack `src/app/_layout.tsx` dengan guard peran. Gunakan `router.push` dengan `classId` dan `sessionId` bila relevan. Cek tujuan rute dan layar yang muncul saat kembali lewat `tests/navigation.test.cjs` |
| Ubah formulir kelas atau sesi | Mulai dari `assistant-practicum.tsx`, lalu ikuti aksi di `mutations.ts` ke `classes.ts` atau `sessions.ts`. Bila field sesi berubah, cek parser `listeners.ts`, rules, dan pembaca lain seperti riwayat yang memakai snapshot. Gunakan request ID yang sama ketika mencoba ulang pembuatan dari form yang sama |
| Ubah peserta atau akses jadwal | Ikuti `roster.ts` → `enrollments` → `subscribeSchedule` di `listeners.ts`. Cek bahwa penambahan dan penghapusan peserta memperbarui jadwal dan akses sesi. Pakai `tests/schedule.test.cjs` untuk perilaku listener dan tes integrasi untuk aturan akses |
| Ubah presensi, izin, atau ulasan | Mulai dari layar partisipasi, lalu buka transaksi di `participation.ts` atau `reviews.ts`. Cocokkan ID, status sesi, write terkait, dan izin baca dengan rules. Uji alur sebelum catatan ada, setelah dikirim, dan dari akun yang berbeda |
| Ubah login atau profil | Ikuti `useAuth.ts` dari identitas Auth ke dokumen profil dan guard root. Cek alur akun baru, akun lama, dan UID saat linking. Gunakan `tests/auth.test.cjs` dan `tests/navigation.test.cjs` |

Saat mengubah query, cek filter kepemilikan di `firestore.rules` dan kebutuhan indeks di `firestore.indexes.json`. Saat menyelidiki pesan akses ditolak, identifikasi pembacaan yang gagal lebih dulu. Detail praktikan membaca kelas, sesi, presensi, dan izin secara terpisah. Perbarui panduan ini bila struktur atau alur utama berubah.

## Verifikasi dan operasi

Untuk perubahan lokal, jalankan `npm run typecheck`, `npm run lint`, dan `npm test`. Untuk model atau CLI operator gunakan `npm test --prefix functions` dan `npm run check --prefix functions`. Tes integrasi `npm run test:emulators` memakai proyek `demo-labsync` dan Java 21+. Jalankan emulator bila pengujian rules memang dibutuhkan dan sesuai instruksi pengguna. Langkah uji perangkat ada di bagian **Demo penerimaan** pada README.

Untuk kode JS/TS pada development build yang kompatibel, gunakan `npx expo start --dev-client` dan reload dari Metro. Build native baru diperlukan bila dependensi atau konfigurasi yang masuk ke aplikasi native berubah. Pakai EAS jika build diminta. Untuk deploy Firebase dan operasi akun atau data aktif, gunakan proyek tujuan yang diotorisasi pengguna.

## Expo dan dependensi

Sebelum mengubah kode yang memakai API Expo, EAS, atau React Native, cek versi mayor Expo di `package.json`. Baca dokumentasi SDK yang sesuai di `https://docs.expo.dev/versions/v<major>.0.0/` dan gunakan [indeks dokumentasi Expo](https://docs.expo.dev/llms.txt) untuk menemukan halaman API yang dibutuhkan. Gunakan [Expo Router](https://docs.expo.dev/router/introduction.md) untuk navigasi.

Saat perlu menambah paket native, gunakan `npx expo install <paket>` dengan pengelola paket repo. Kelola konfigurasi native dari `app.json` dan config plugin melalui Continuous Native Generation. Direktori `android/` dan `ios/` yang dihasilkan mengikuti konfigurasi tersebut. Aplikasi memakai development build karena Firebase dan Google Sign-In memerlukan modul native. Profil EAS ada di `eas.json` dan prosedur Android ada di README.
