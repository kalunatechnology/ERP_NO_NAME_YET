# Triage Security Report 2026-11-30

## Cakupan data

- Sumber JSON memuat 1.225 skenario FAIL pada 1.153 endpoint unik.
- Laporan Markdown sumber hanya menampilkan 199 baris detail. Daftar lengkap tanpa PASS ada di [security_report_failed_only_20261130.md](security_report_failed_only_20261130.md).
- Sebaran status aktual: 403 (722), 404 (213), 400 (201), 503 (35), 201 (22), 200 (14), 429 (8), 401 (7), 204 (2), dan 1 respons lain.

## Bypass yang ditemukan dan diperbaiki

1. **Mutasi proyek oleh DIRECTOR — dikonfirmasi.** Laporan mencatat 22 operasi POST yang mengembalikan HTTP 201 untuk persona DIRECTOR. Middleware `restrictActiveRoleMutations` semula melewati guard lebih awal jika `moduleAccess.accessMode === 'ASSIGNMENT'`. Guard sekarang memeriksa role aktif sebelum shortcut assignment. Uji regresi menegaskan DIRECTOR ditolak untuk mutasi sementara role operasional tetap diteruskan ke pemeriksaan route.
2. **Notifikasi lintas perusahaan — celah di query, status 200 belum membuktikan IDOR.** Route menandai notifikasi berdasarkan ID dan penerima, tetapi belum membatasi `company_id`; ID acak yang tidak ada tetap menerima respons idempoten 200. Query sekarang menyertakan perusahaan aktif. Daftar, tandai satu, dan tandai semua notifikasi juga dibatasi ke perusahaan yang dipilih, termasuk saat konteks perusahaan null.
3. **DDMRP buffer — skenario IDOR memakai nama parameter salah.** Endpoint memakai `:productId`, sedangkan tes mengirim path parameter `id`; runner lalu mengirim ID fixture lokal. Di kode, service juga belum memverifikasi produk milik perusahaan pemanggil. Service sekarang memastikan produk berada dalam company dan tenant yang sama sebelum membuat atau mengubah buffer. File skenario sudah memakai `productId`, dan dry-run mengonfirmasi ID invalid masuk ke URL yang benar.
4. **Notifikasi lintas company — sebelumnya respons sukses palsu.** Query sudah dibatasi ke user dan company, tetapi route mengembalikan `200 success` walau tidak ada notifikasi yang cocok. Service sekarang mengembalikan `404` jika update tidak menemukan notifikasi dalam scope user/company; ID lintas company dan ID tak dikenal mendapat respons sama.
5. **Biaya proyek — lookup resource tidak memvalidasi proyek.** Query biaya sudah memfilter `company_id`, sehingga report menerima daftar kosong dan tidak membuktikan kebocoran. Endpoint kini memastikan proyek ditemukan di company aktif sebelum membaca biaya; proyek tak dikenal atau milik company lain mengembalikan `404`.
6. **Aksi sensitif Tier 3 — ada guard yang hilang atau terlalu lemah.** Dari 73 baris report, 71 memakai ID yang tidak ditemukan, satu terhenti di validasi alasan reversal, dan satu terkena 503; respons ini sendiri tidak membuktikan aksi berhasil. Pemeriksaan source mengungkap celah sebelum record lookup: CRUD Core dan Master Data belum membatasi DELETE berdasarkan role, Inventory DELETE hanya melewati entitlement WRITE, posting movement Inventory hanya meminta WRITE, reversal Finance tidak dipetakan ke capability APPROVE, dan command status dokumen Core tidak memeriksa role. Guard role/capability sekarang diterapkan sebelum lookup atau mutasi.

## FAIL yang merupakan skenario atau lingkungan

- **HTTP 200 pada biaya proyek** tidak membuktikan kebocoran: query sudah menyaring `company_id`, dan respons yang dilaporkan berisi daftar kosong. Tes memakai ID dummy dan hanya menerima 403/404.
- **HTTP 200 pada GET costing policies untuk Tier 2/3** sesuai kode: batas Tier 1 diterapkan pada mutasi, bukan pembacaan.
- **HTTP 404 pada `/internal/marbot` root** bukan bypass. Path root tidak terdaftar; route internal yang ada berada di path anak dan memverifikasi request HMAC.
- Mayoritas **403** mencerminkan akun QA tanpa assignment modul aktif. Respons tersebut menunjukkan akses ditolak, bukan endpoint bocor.
- Banyak **404** berasal dari ID resource fixture yang tidak ada; hasil ini tidak menguji guard terhadap record yang benar-benar ada.
- **400** terkait payload yang tidak memenuhi kontrak endpoint. **503** menyatakan database belum siap. **429** menunjukkan rate limiter aktif. **204** pada logout adalah respons normal, tetapi tidak dicantumkan dalam ekspektasi tes.
- Report memuat 296 kasus catatan “mutasi DIRECTOR tidak diblokir”: 22 POST benar-benar membuat resource (201), 134 berakhir 404 karena fixture tidak ditemukan, dan 140 berakhir 400 karena payload tidak valid. Guard role aktif kini diperiksa sebelum jalur module-assignment.

## Verifikasi lokal

- Lulus: typecheck backend.
- Lulus: typecheck backend dan uji terarah role aktif pada jalur assignment, scope notifikasi (termasuk 404 untuk ID di luar scope), dan scope DDMRP.
- Ditinjau: kedua route biaya memvalidasi keberadaan proyek di company aktif sebelum mengambil biaya; belum ada uji route terpisah untuk jalur ini.
- Lulus: uji capability assignment memastikan reversal jurnal dan posting movement memerlukan APPROVE, DELETE Inventory memerlukan DELETE, dan role STAFF ditolak pada penghapusan CRUD Core.
- `test:q11` dan `test:inventory:unit` berhenti pada assertion lama yang tidak terkait perubahan ini, sebelum mencapai bagian pengujian yang ditambahkan. Error dan barisnya dilaporkan pada sesi kerja.
- Security suite penuh terhadap server tidak dijalankan ulang; runner mengirim ribuan request dan membuat record, jadi verifikasi lokal memakai unit test terarah.
- Contoh konfigurasi API test sudah dibersihkan: DATABASE_URL kini placeholder, bukan credential.
- File .env aktual tidak dibaca atau diubah. Dry-run menunjukkan target runner adalah host eksternal, jadi pengujian yang menulis data ditahan agar tidak mengubah server bersama.
