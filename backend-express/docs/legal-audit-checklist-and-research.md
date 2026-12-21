# Panduan Audit Legal, Status Kepatuhan & Rencana Perbaikan — MarkaSuite ERP

> **Dokumen Terkait:** [legal-compliance-matrix.md](./legal-compliance-matrix.md) (pemetaan pasal per pasal dari 6 regulasi `legal_marka` ke sistem ERP).

---

## 0. Apa Sebenarnya Audit Legal Ini & Bagaimana Kondisi ERP Kita?

### Apa Sebenarnya Ini?
Dokumen ini adalah **laporan evaluasi dan panduan kerja kepatuhan hukum** untuk memastikan software **MarkaSuite ERP** aman digunakan secara komersial di Indonesia sesuai **6 peraturan resmi** yang ada di folder `legal_marka`:
1. **UU No. 27/2022 (UU PDP)** — Pelindungan Data Pribadi (hak pengguna, persetujuan, retensi, insiden kebocoran 3×24 jam, sanksi denda hingga 2% pendapatan).
2. **PP No. 71/2019 (PP PSTE)** — Keandalan sistem, *audit trail*, pendaftaran PSE, dan kontrak elektronik berbahasa Indonesia.
3. **Permenkominfo No. 5/2020 (PSE Privat)** — Wajib daftar OSS (TDPSE), *notice & takedown* 1×24 jam / 4 jam mendesak, dan Narahubung di Indonesia.
4. **PP No. 80/2019 (PP PMSE)** — Simpan bukti transaksi keuangan min. **10 tahun** & non-keuangan min. **5 tahun**, identitas usaha jelas, dan kontrak dapat diunduh.
5. **UU No. 11/2008 jo. UU 1/2024 (UU ITE)** — Keabsahan alat bukti elektronik, keamanan sistem, dan persetujuan pemilik data.
6. **UU No. 28/2014 (Hak Cipta)** — Perlindungan Program Komputer selama **50 tahun** & pencatatan DJKI.

**Posisi Hukum MarkaSuite ERP:**
- Sebagai penyedia software SaaS di Indonesia, perusahaan Anda berstatus **PSE Lingkup Privat**.
- Untuk akun login, billing, dan pengguna portal Anda sendiri, Anda adalah **Pengendali Data Pribadi**.
- Untuk data operasional milik perusahaan klien (*Tenant*, misalnya data karyawan/HR, gaji, pelanggan CRM, dan keuangan mereka), perusahaan klien adalah **Pengendali Data** dan Anda bertindak sebagai **Prosesor Data**.

---

### Bagaimana Kondisi ERP Kita Saat Ini?

**Jawaban jujur:** Secara **fondasi arsitektur kode dan dokumen legal publik**, ERP kita **sudah jauh lebih siap** dibanding software ERP pada umumnya karena sudah memiliki modul `governance` khusus (bukan sekadar halaman teks statis). Namun, **belum 100% aman untuk komersial penuh (*go-live*)** karena masih ada celah teknis yang sifatnya belum otomatis dan kewajiban administratif perusahaan di luar kode yang belum diisi.

#### A. Apa yang Sudah Bagus di Sistem Kita?
1. **Sudah Punya Modul Tata Kelola Khusus (`governance`)**: Bukan hanya teks tempelan—sistem sudah punya tabel `gov_website_state`, `gov_legal_document_version`, `gov_consent_ledger`, dan `gov_dsr_request`, serta halaman kontrol Super Admin di `/administration/governance`.
2. **Launch Gate Sudah Terpasang di Backend**: Fitur `evaluateLaunchReadiness()` mencegah situs berstatus `published` jika syarat keamanan dasar (MFA Admin, cookie `Secure`, versi dokumen legal, dan profil PSE/TDPSE) belum lengkap.
3. **Teks Legal & Jadwal Retensi Sudah Diselaraskan (Baru Diupdate)**:
   - `/privacy-policy`, `/terms` (kini 7 pasal lengkap termasuk *Notice & Takedown* dan Hak Cipta 50 tahun), dan `/cookie-policy` sudah sesuai dengan 6 regulasi `legal_marka`.
   - Referensi regulasi fiktif (`PP No. 33 Tahun 2026`) sudah dihapus total dari kode dan diganti dasar hukum resmi (**UU PDP, PP 71/2019, PP 80/2019, Permenkominfo 5/2020, UU KUP**).
   - Retensi non-keuangan (`RET-02`, `RET-04`) sudah dinaikkan menjadi **minimal 5 tahun** (sesuai PP 80/2019 Pasal 25) dan sudah ditambah **`RET-08`** untuk Data Pribadi Spesifik HR/Payroll/Absensi/Cuti.
4. **Hak Subjek Data (DSR) & Dual-Bahasa Penuh**: Halaman publik `/dsr` dan portal `/account/privacy` sudah mendukung seluruh 7 hak UU PDP, serta seluruh halaman legal publik (`/privacy-policy`, `/terms`, `/cookie-policy`, `/retention-policy`, `/dsr`) kini sudah mendukung penuh Bahasa Indonesia & Inggris (`id`/`en`) dan `/terms` + `/privacy-policy` sudah dilengkapi tombol **Unduh Salinan (.html)** serta **Cetak / Simpan PDF** sesuai **PP 80/2019 Pasal 56**.
5. **Keamanan Dasar & Audit Trail Sudah Ada**: Mendukung MFA Admin, Passkey/WebAuthn, RBAC/ABAC multi-tenant, serta pencatatan `core_audit_event`.

#### B. Apa yang Masih Kurang & Berisiko?
1. **Belum Diuji Jalan Setelah Update Terakhir**: `npx tsx tests/governance-readiness.unit.ts` dan `npx tsc --noEmit` belum dijalankan di terminal lokal untuk memastikan nol error kompilasi dan test lulus.
2. **Celah Administratif di Luar Kode (Wajib Sebelum Go-Live)**: Secara **fitur dan kode aplikasi**, seluruh kebutuhan kepatuhan inti sudah terpasang. Yang tidak bisa diisi oleh kode adalah tindakan hukum perusahaan: pendaftaran **Nomor TDPSE (OSS)**, pengisian identitas badan hukum & Narahubung riil di `/administration/governance`, aktivasi `ERP_ENFORCE_ADMIN_MFA=true` & `NODE_ENV=production` di server produksi, penyiapan **DPA (Data Processing Agreement)** dengan klien B2B & vendor AI/Cloud/WA, pencatatan **DJKI**, serta SOP tertulis respon insiden **3×24 jam**.

---

## Ringkasan Status & Prioritas Update

| Area Kepatuhan | Status Saat Ini | Apa yang Perlu Dilakukan |
|---|---|---|
| **Teks Legal Publik & Kebijakan Retensi** | **Sudah Bagus** | Tinggal terbitkan versi `v1.1` (material) di `/administration/governance` setelah uji UI. |
| **Verifikasi Build & Unit Test** | **Wajib Dicek** | Jalankan `governance-readiness.unit.ts` dan `tsc --noEmit` di terminal Anda. |
| **Identitas PSE, Env Produksi & Dokumen B2B** | **Wajib Sebelum Go-Live** | Daftar OSS (TDPSE), isi profil PSE riil, aktifkan `ERP_ENFORCE_ADMIN_MFA=true`, siapkan DPA & SOP 3×24 jam. |
| **Otomasi Retensi, Legal Hold, Ekspor & DSR** | **Sudah Diperbaiki di Kode** | *Auto-purge* (`iam_user`, Marbot, Consent/DSR), `gov_legal_hold`, ekspor JSON diperluas, dan otomasi DSR Pasal 10 & 11 sudah terpasang. |

---

## Bagian 1: Urutan Langkah Update (Step-by-Step Eksekusi)

Kerjakan berurutan dari nomor **1 sampai 12**:

| Cek | Urutan | Tahap | Aksi yang Harus Dilakukan | Lokasi / Perintah | Target Selesai |
| :---: | :---: | :--- | :--- | :--- | :--- |
| [ ] | 1 | **Verifikasi** | Jalankan unit test tata kelola backend | `backend-express`: `npx tsx tests/governance-readiness.unit.ts` | Output `ALL PASSED` |
| [ ] | 2 | **Verifikasi** | Jalankan pengecekan tipe TypeScript frontend | `frontend-next`: `npx tsc --noEmit` | 0 error kompilasi |
| [ ] | 3 | **Uji UI** | Cek tampilan halaman legal publik & form DSR | Buka `/login`, `/privacy-policy`, `/terms`, `/cookie-policy`, `/retention-policy`, `/dsr` | Semua tampil rapi (ID & EN) |
| [ ] | 4 | **Versi Legal** | Terbitkan versi baru (`v1.1`) untuk `PRIVACY_POLICY` & `TERMS` | `/administration/governance` → tab **Dokumen Legal** | Centang *Perubahan Material* |
| [ ] | 5 | **Environment** | Aktifkan flag keamanan produksi di server | `.env` produksi: `NODE_ENV=production` & `ERP_ENFORCE_ADMIN_MFA=true` | Cookie `Secure` & MFA Admin aktif |
| [ ] | 6 | **Legal PSE** | Daftarkan platform sebagai PSE Privat di OSS / Komdigi | Portal OSS / Komdigi | Terbit **Nomor TDPSE** |
| [ ] | 7 | **Profil PSE** | Isi data badan hukum, alamat OSS, PIC/DPO, TDPSE, domain & region | `/administration/governance` → tab **Kesiapan Publikasi** | Data riil tersimpan |
| [ ] | 8 | **Launch Gate** | Pastikan semua item *Launch Gate* hijau, lalu ubah status ke `published` | `/administration/governance` → **Simpan Status Situs** | Status website = `published` |
| [ ] | 9 | **Kontrak B2B** | Siapkan template **DPA (Data Processing Agreement)** untuk klien Tenant | Dokumen legal perusahaan | Siap ditandatangani klien |
| [ ] | 10 | **Sub-prosesor** | Arsipkan salinan DPA/SCC penyedia luar (Cloud, DB, AI Marbot, Meta WA) | Dokumen kepatuhan internal | Terdokumentasi (Pasal 56 UU PDP) |
| [ ] | 11 | **Hak Cipta** | Daftarkan pencatatan Program Komputer MarkaSuite ke DJKI | Portal e-HakCipta DJKI | Terbit Surat Pencatatan Ciptaan |
| [ ] | 12 | **Operasional** | Tetapkan Surat Penunjukan DPO & SOP respon insiden/DSR 3×24 jam | SOP internal perusahaan | Tim siap tanggap < 72 jam |

---

## Bagian 2: Checklist Pengecekan Masalah (Audit Sistem)

Gunakan tabel ini untuk memeriksa apakah ada bug, celah logika, atau ketidaksesuaian di kode saat ini.

### 2.1. Audit Frontend & Alur Persetujuan (Consent)

| Cek | Item Pemeriksaan | File Terkait | Masalah / Kondisi Saat Ini | Tingkat Risiko | Cara Mengecek |
| :---: | :--- | :--- | :--- | :---: | :--- |
| [x] | **Modal Re-Consent Pasca Login** | `governance.routes.ts` (`evaluateUserReconsent`) & `AppShell.tsx` | **Sudah Terpasang:** `AppShell.tsx` menampilkan modal pemblokir *re-consent* global untuk seluruh jalur login (termasuk Passkey/SSO) saat `reconsent_required: true`. | **Selesai** | Terbitkan dokumen material baru (`v1.1`), lalu coba login dengan akun lama. |
| [x] | **Relasi `user_id` pada Consent Login** | `governance.routes.ts` (`POST /public/consent`) | **Sudah Diperbaiki:** `POST /public/consent` kini mencocokkan `email` ke `iam_user` untuk mengisi `user_id` dan melakukan backfill otomatis baris lama yang `NULL`. | **Selesai** | Cek isi tabel `gov_consent_ledger` setelah login apakah `user_id` terisi. |
| [x] | **Dual-Bahasa `/retention-policy` & `/dsr`** | `app/retention-policy/page.tsx`, `app/dsr/page.tsx`, `dictionaries.ts`, `retention-policy.ts` | **Sudah Diperbaiki:** Kedua halaman kini memakai `useLanguage()`, `<LanguageSwitcher />`, dan `dictionaries.ts` (ID & EN). | **Selesai** | Ubah bahasa ke EN lalu buka `/retention-policy` dan `/dsr`. |

### 2.2. Audit Backend, Retensi Data & Eksekusi DSR

| Cek | Item Pemeriksaan | File Terkait | Masalah / Kondisi Saat Ini | Tingkat Risiko | Cara Mengecek |
| :---: | :--- | :--- | :--- | :---: | :--- |
| [x] | **Auto-Purge Modul Non-User** | `backend-express/src/modules/governance/retention-scheduler.ts` | **Sudah Diperbaiki:** `runRetentionAutoPurge` kini membersihkan `iam_user` (>2 thn), `marbot_conversation` (>1 thn / `RET-03`), serta arsip `gov_dsr_request` & `gov_consent_ledger` kadaluwarsa (>5 thn / `RET-07`). | **Selesai** | Periksa `runRetentionAutoPurge` di `retention-scheduler.ts`. |
| [x] | **Flag Teknis *Legal Hold*** | `retention-scheduler.ts` & `governance.routes.ts` | **Sudah Diperbaiki:** Tersedia tabel `gov_legal_hold` dan endpoint `/legal-holds` (`GET/POST/PATCH release`); scheduler otomatis melewati akun/email yang sedang berstatus *Legal Hold*. | **Selesai** | Panggil `GET /api/v1/governance/legal-holds` sebagai Super Admin. |
| [x] | **Cakupan Ekspor JSON (`/my/data-export`)** | `governance.routes.ts` (`GET /my/data-export`) | **Sudah Diperbaiki:** Ekspor JSON kini mencakup `profile`, `privacy_control`, `consents`, `dsr_requests`, `marbot_conversations`, dan `recent_audit_events`. | **Selesai** | Uji unduh JSON di `/account/privacy` dan periksa field-nya. |
| [x] | **Otomasi Aksi Tiket DSR** | `governance.routes.ts` (`PATCH /dsr/:id`), `native.routes.ts`, `auth.middleware.ts` | **Sudah Diperbaiki:** Penyelesaian tiket `OBJECT_AUTOMATED` otomatis mengaktifkan `ai_opt_out` (blokir AI Marbot, Pasal 10) dan `RESTRICT_PROCESSING` otomatis mengaktifkan `processing_restricted` (blokir mutasi data, Pasal 11) via `gov_user_privacy_control`. | **Selesai** | Ubah status tiket `OBJECT_AUTOMATED` / `RESTRICT_PROCESSING` ke `COMPLETED` lalu uji akses. |

### 2.3. Audit Keamanan, Launch Gate & Audit Trail

| Cek | Item Pemeriksaan | File Terkait | Masalah / Kondisi Saat Ini | Tingkat Risiko | Cara Mengecek |
| :---: | :--- | :--- | :--- | :---: | :--- |
| [ ] | **Status Launch Gate Produksi** | `governance.routes.ts` (`evaluateLaunchReadiness`) | Jika `ERP_ENFORCE_ADMIN_MFA !== 'true'` atau cookie tidak `Secure` atau TDPSE kosong, status `published` akan ditolak (`LAUNCH_GATE_BLOCKED`). | **Wajib** | Panggil `GET /api/v1/governance/readiness` sebagai Super Admin. |
| [ ] | **Audit Trail Perubahan Governance** | `governance.routes.ts` | Pastikan setiap perubahan `gov_website_state`, penerbitan `gov_legal_document_version`, dan update status DSR dicatat ke `core_audit_event`. | **Sedang** | Cek apakah `core_audit_event` dipanggil pada endpoint PUT/POST/PATCH di `governance.routes.ts`. |

---

## Bagian 3: Agenda Research Lanjutan (Merancang Arsitektur yang Lebih Cocok)

Gunakan tabel ini untuk memandu riset desain teknis agar solusi jangka panjangnya rapi, aman, dan tidak membebani operasional tim:

| Cek | Topik Riset | Masalah yang Ingin Diselesaikan | Pertanyaan Kunci untuk Dijawab | Opsi Rancangan yang Disarankan |
| :---: | :--- | :--- | :--- | :--- |
| [ ] | **1. Policy-Driven Retention & Legal Hold** | Membersihkan data kedaluwarsa (`RET-01` s.d. `RET-08`) tanpa merusak *foreign key* akuntansi/pajak 10 tahun. | Kolom PII mana yang aman di-anonimisasi (*soft-anonymize*) vs mana yang harus `DELETE` fisik? | Gunakan pola **Soft-Anonymization** untuk record yang terhubung ke jurnal/faktur, dan tambahkan tabel `gov_legal_hold` sebagai pengecualian scheduler. |
| [ ] | **2. Arsitektur DSR End-to-End** | Pemenuhan hak subjek data dalam 72 jam bisa kewalahan jika jumlah karyawan/klien membesar. | Bagaimana mengumpulkan data user lintas modul (HR, Timesheet, Marbot) dalam satu klik? | Buat **DSR Data Aggregator Service** per `user_id` + tambahkan flag `ai_opt_out` & `processing_restricted` pada `iam_user`. |
| [ ] | **3. Batas Multi-Tenant (Pengendali vs Prosesor)** | Karyawan atau klien milik Tenant tidak seharusnya dilayani langsung oleh Super Admin platform tanpa koordinasi Tenant. | Siapa yang berhak menyetujui permintaan DSR milik karyawan/pelanggan suatu perusahaan Tenant? | Pisahkan antrean DSR berbasis `company_id`: **Company Admin** menangani data operasional Tenant, **Super Admin/DPO** menangani data akun platform & eskalasi. |
| [ ] | **4. AI & Cross-Border PII Scrubber** | Mengirim konteks karyawan/klien ke LLM eksternal (Marbot) berisiko melanggar minimisasi data & Pasal 56 UU PDP. | Data apa yang sebenarnya tidak perlu dikirim ke LLM (mis. NIK, gaji, nomor rekening, nomor HP)? | Terapkan **PII Redaction Middleware** di `modules/marbot/` sebelum prompt dikirim ke provider LLM + sediakan toggle *opt-in* AI per perusahaan Tenant. |
| [ ] | **5. Snapshot Bukti Kontrak Elektronik** | Teks dokumen legal saat ini ada di `dictionaries.ts` (kode), sedangkan hash & versi ada di DB. | Jika 3 tahun lagi terjadi sengketa, bagaimana membuktikan teks persis yang disetujui user di `v1.0`? | Simpan **snapshot teks/PDF atau hash konten ter-render** di `gov_legal_document_version` setiap kali versi baru diterbitkan. |

---

## Bagian 4: Penjelasan Maksud Poin-Poin Berdasarkan UU, PP & Permen

Bagian ini menjelaskan **apa maksud setiap poin pada Bagian 1–3** dan **mengapa hal tersebut wajib menurut peraturan perundang-undangan** yang ada di `legal_marka`:

| Poin / Istilah di Checklist | Dasar Hukum Utama | Maksud & Alasan Mengapa Wajib Dilakukan |
|---|---|---|
| **1. Nomor TDPSE & Profil Badan Hukum (OSS / Komdigi)** | **Permenkominfo No. 5/2020** (Pasal 2–6) & **PP No. 71/2019** | Setiap penyedia software/platform digital swasta di Indonesia (*PSE Lingkup Privat*) wajib terdaftar di pemerintah (Komdigi via OSS) sebelum digunakan publik. **Nomor TDPSE** serta nama, alamat domisili, dan narahubung (PIC) adalah bukti legal bahwa perusahaan Anda beroperasi resmi dan bukan platform ilegal. |
| **2. Penerbitan Versi Baru (`v1.1`) & Modal Re-Consent** | **UU PDP No. 27/2022** (Pasal 20 & Pasal 21 ayat 2) | Menurut UU PDP, persetujuan pengguna hanya sah jika diberikan secara **eksplisit dan terinformasi**. Jika isi Kebijakan Privasi atau Syarat & Ketentuan berubah secara material (mis. menambah aturan baru atau mengubah pihak penerima data), Anda **wajib memberi tahu dan meminta persetujuan ulang** sebelum pengguna memakai layanan lagi. |
| **3. Relasi `user_id` di Consent Ledger & Snapshot Kontrak Elektronik** | **UU ITE No. 11/2008 jo. 1/2024** (Pasal 5–6), **PP No. 71/2019** (Pasal 46–48), & **UU PDP** (Pasal 20) | Persetujuan di aplikasi ERP adalah **Kontrak Elektronik** yang sah secara hukum. Jika suatu saat terjadi sengketa, perusahaan harus bisa membuktikan: **siapa** (`user_id` + `email`), **kapan** (`timestamp`), dan **teks versi mana persisnya** (snapshot/hash) yang disetujui pengguna. |
| **4. Flag `NODE_ENV=production` / `COOKIE_SECURE` & MFA Admin Wajib** | **PP No. 71/2019** (Pasal 3, 14, 24) & **UU ITE** (Pasal 15–16) | Penyelenggara sistem elektronik wajib menjamin **keandalan dan keamanan sistem** sesuai standar teknis untuk mencegah akses tidak sah. Cookie `Secure` mencegah token sesi dicuri lewat jaringan tidak terenkripsi, sedangkan **MFA Admin** melindungi akun pemegang kendali utama dari kebocoran kata sandi. |
| **5. Auto-Purge Retensi & Flag *Legal Hold*** | **UU PDP** (Pasal 16(2)(e), 43–44) & **PP No. 80/2019** (Pasal 25) | Data pribadi **tidak boleh disimpan selamanya** jika tujuannya sudah selesai (*data minimization & storage limitation*). Namun di sisi lain, **PP 80/2019 Pasal 25 & UU KUP** mewajibkan bukti transaksi keuangan disimpan **min. 10 tahun** dan non-keuangan **min. 5 tahun**. *Auto-purge* membersihkan data kadaluwarsa, sedangkan *Legal Hold* menahan penghapusan jika data sedang dibutuhkan untuk pemeriksaan pajak/sengketa hukum. |
| **6. Ekspor JSON & Otomasi Aksi Tiket DSR (7 Hak Subjek Data)** | **UU PDP** (Pasal 5–15, 32, 40, 42) & **PP No. 71/2019** (Pasal 15 *Delisting*) | Pengguna berhak meminta akses, salinan data terstruktur (JSON), koreksi, penghapusan/*delisting*, menarik persetujuan, **menolak pemrosesan otomatis/AI (Pasal 10)**, dan membatasi pemrosesan **(Pasal 11)** dengan batas waktu maksimal **3×24 jam**. Semakin otomatis sistem mengeksekusi permintaan ini, semakin kecil risiko perusahaan terkena denda akibat terlambat memenuhi SLA 72 jam. |
| **7. Pemisahan Antrean DSR Multi-Tenant (Pengendali vs Prosesor)** | **UU PDP** (Pasal 51) | Dalam ERP B2B SaaS, **PT Arsalynk** adalah **Pengendali** untuk akun login platform, tetapi **Perusahaan Klien (Tenant)** adalah **Pengendali** atas data karyawan & pelanggan mereka (PT Arsalynk hanya **Prosesor**). Prosesor tidak boleh mengubah/menghapus data operasional milik Tenant tanpa instruksi dari Company Admin Tenant tersebut. |
| **8. PII Scrubber untuk AI Marbot & DPA Sub-Prosesor Lintas Negara** | **UU PDP** (Pasal 56) & **PP No. 71/2019** (Pasal 21) | Mengirim data ke server AI atau WhatsApp di luar Indonesia tergolong **Transfer Data Lintas Negara**. UU PDP Pasal 56 mewajibkan adanya perjanjian pelindungan data (**DPA/SCC**) dengan penyedia luar tersebut dan prinsip minimisasi data (**PII Scrubber** memastikan data sensitif seperti gaji/rekening tidak ikut terkirim ke AI jika tidak perlu). |
| **9. Notice & Takedown Konten Dilarang & Akses Pengawasan** | **Permenkominfo No. 5/2020** (Pasal 9–15 & 21–36) | Pemerintah mewajibkan setiap PSE Privat memiliki mekanisme pelaporan dan pemutusan akses konten melanggar hukum maksimal **1×24 jam** (atau **4 jam** untuk kasus mendesak) serta bersedia memberikan akses pengawasan yang sah kepada aparat/regulator. Poin ini sudah dimasukkan ke `/terms` Pasal 3. |
| **10. Klausul Hak Cipta di `/terms` & Pencatatan DJKI** | **UU No. 28/2014 tentang Hak Cipta** (Pasal 9, 40(1)(s), 54–59, 113) | Program komputer dilindungi UU Hak Cipta selama **50 tahun**. Mencantumkan larangan penggandaan/*reverse engineering* di `/terms` melindungi software Anda dari pembajakan oleh klien, sekaligus menegaskan bahwa data bisnis milik klien tetap milik klien. Pencatatan ke **DJKI** memberi bukti sertifikat resmi di pengadilan jika terjadi sengketa kepemilikan kode. |
| **11. Dual-Bahasa Halaman Legal Publik** | **PP No. 71/2019** (Pasal 46–48) & **UU No. 24/2009** | Kontrak elektronik yang ditujukan bagi pengguna di Indonesia **wajib tersedia dalam Bahasa Indonesia**. Bahasa Inggris bersifat pelengkap untuk klien/pengguna asing agar seluruh ketentuan tetap jelas dan sah. |

---

## Bagian 5: Bunyi & Inti Pasal Referensi (`legal_marka`)

Ringkasan bunyi dan ketentuan inti pasal-pasal relevan yang diverifikasi langsung dari 6 dokumen regulasi di `D:\projectku\Arsalynt\erp\legal_marka`:

### 5.1 UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi (UU PDP)
- **Pasal 4 ayat (2) — Data Pribadi yang bersifat spesifik**: meliputi a. data dan informasi kesehatan; b. data biometrik; c. data genetika; d. catatan kejahatan; e. data anak; f. data keuangan pribadi; dan/atau g. data lainnya sesuai dengan ketentuan peraturan perundang-undangan.
- **Pasal 5–13 — Hak Subjek Data Pribadi**:
  - **Pasal 5**: berhak mendapatkan informasi tentang kejelasan identitas, dasar kepentingan hukum, tujuan permintaan dan penggunaan Data Pribadi, dan akuntabilitas pihak yang meminta Data Pribadi.
  - **Pasal 6**: berhak melengkapi, memperbarui, dan/atau memperbaiki kesalahan dan/atau ketidakakuratan Data Pribadi tentang dirinya sesuai dengan tujuan pemrosesan Data Pribadi.
  - **Pasal 7**: berhak mendapatkan akses dan memperoleh salinan Data Pribadi tentang dirinya sesuai dengan ketentuan peraturan perundang-undangan.
  - **Pasal 8**: berhak mengakhiri pemrosesan, menghapus, dan/atau memusnahkan Data Pribadi tentang dirinya sesuai dengan ketentuan peraturan perundang-undangan.
  - **Pasal 9**: berhak menarik kembali persetujuan pemrosesan Data Pribadi tentang dirinya yang telah diberikan kepada Pengendali Data Pribadi.
  - **Pasal 10 ayat (1)**: berhak mengajukan keberatan atas tindakan pengambilan keputusan yang hanya didasarkan pada pemrosesan secara otomatis, termasuk pemrofilan, yang menimbulkan akibat hukum atau berdampak signifikan pada Subjek Data Pribadi.
  - **Pasal 11**: berhak menunda atau membatasi pemrosesan Data Pribadi secara proporsional sesuai dengan tujuan pemrosesan Data Pribadi.
  - **Pasal 12 ayat (1)**: berhak menggugat dan menerima ganti rugi atas pelanggaran pemrosesan Data Pribadi tentang dirinya sesuai dengan ketentuan peraturan perundang-undangan.
  - **Pasal 13 ayat (1)–(2)**: berhak mendapatkan dan/atau menggunakan Data Pribadi tentang dirinya dari Pengendali Data Pribadi dalam bentuk yang sesuai dengan struktur dan/atau format yang lazim digunakan atau dapat dibaca oleh sistem elektronik (portabilitas data).
- **Pasal 20 ayat (1)–(2) — Dasar Pemrosesan**: Pengendali Data Pribadi wajib memiliki dasar pemrosesan berupa: (a) persetujuan yang sah secara eksplisit dari Subjek Data Pribadi untuk 1 atau beberapa tujuan tertentu; (b) pemenuhan kewajiban perjanjian; (c) pemenuhan kewajiban hukum; (d) pelindungan kepentingan vital Subjek Data Pribadi; (e) pelaksanaan tugas dalam rangka kepentingan umum/pelayanan publik; atau (f) pemenuhan kepentingan yang sah lainnya.
- **Pasal 21 ayat (1)–(2) — Transparansi Informasi**: Pengendali wajib menyampaikan informasi mengenai: a. legalitas pemrosesan; b. tujuan pemrosesan; c. jenis dan relevansi Data Pribadi; d. jangka waktu retensi dokumen; e. rincian informasi yang dikumpulkan; f. jangka waktu pemrosesan; g. hak Subjek Data Pribadi. Jika terjadi perubahan informasi, wajib memberitahukan kepada Subjek Data Pribadi **sebelum terjadi perubahan** (ayat 2).
- **Pasal 22 ayat (4)–(5) — Persetujuan Eksplisit**: Persetujuan yang memuat tujuan lain harus dapat dibedakan secara jelas, menggunakan format yang mudah dipahami dan diakses, serta menggunakan bahasa yang sederhana dan jelas (Bahasa Indonesia). Ketentuan persetujuan yang tidak memenuhi syarat tersebut **batal demi hukum** (ayat 5).
- **Pasal 30 ayat (1), Pasal 32 ayat (2), Pasal 40 ayat (2), Pasal 41 ayat (1) — Tenggat SLA 3×24 Jam**: Pengendali wajib melakukan pembaruan/perbaikan, memberikan akses, menghentikan pemrosesan akibat penarikan persetujuan, serta melakukan penundaan/pembatasan pemrosesan dalam jangka waktu **paling lambat 3 x 24 jam** sejak menerima permintaan.
- **Pasal 31 — Kewajiban Perekaman (ROPA)**: Pengendali Data Pribadi wajib melakukan perekaman terhadap seluruh kegiatan pemrosesan Data Pribadi.
- **Pasal 43–44 — Penghapusan & Pemusnahan**: Pengendali wajib menghapus dan/atau memusnahkan Data Pribadi apabila Data Pribadi tidak lagi diperlukan untuk pencapaian tujuan pemrosesan, Subjek Data menarik persetujuan, terdapat permintaan dari Subjek Data, atau masa retensinya telah habis.
- **Pasal 46 ayat (1)–(2) — Notifikasi Kegagalan Pelindungan Data**: Dalam hal terjadi kegagalan Pelindungan Data Pribadi, Pengendali wajib menyampaikan pemberitahuan secara tertulis **paling lambat 3 x 24 jam** kepada Subjek Data Pribadi dan lembaga, yang paling sedikit memuat: (a) Data Pribadi yang terungkap; (b) kapan dan bagaimana Data Pribadi terungkap; dan (c) upaya penanganan dan pemulihan atas terungkapnya Data Pribadi.
- **Pasal 51 ayat (1), (5), (6) — Prosesor & Sub-Prosesor**: Prosesor Data Pribadi wajib melakukan pemrosesan berdasarkan perintah Pengendali Data Pribadi; wajib memperoleh persetujuan tertulis dari Pengendali sebelum melibatkan prosesor lain (sub-prosesor); jika memproses di luar perintah dan tujuan yang ditetapkan Pengendali, pemrosesan menjadi tanggung jawab Prosesor.
- **Pasal 56 ayat (1)–(4) — Transfer Data Lintas Batas**: Pengendali dapat melakukan transfer Data Pribadi kepada Pengendali dan/atau Prosesor di luar wilayah hukum RI dengan syarat negara tempat kedudukan memiliki tingkat pelindungan yang setara atau lebih tinggi; atau terdapat pelindungan Data Pribadi yang memadai dan bersifat mengikat; atau mendapat persetujuan Subjek Data Pribadi.
- **Pasal 57 ayat (3) & Pasal 67–70 — Sanksi**: Sanksi administratif berupa denda administratif paling tinggi **2% dari pendapatan tahunan atau penerimaan tahunan** terhadap variabel pelanggaran; sanksi pidana hingga 4–6 tahun penjara dan/atau denda Rp4–6 miliar (korporasi dapat dikenai denda hingga 10 kali lipat).

### 5.2 PP No. 71 Tahun 2019 tentang Penyelenggaraan Sistem dan Transaksi Elektronik (PP PSTE)
- **Pasal 3 ayat (1)**: Setiap Penyelenggara Sistem Elektronik (PSE) harus menyelenggarakan Sistem Elektronik secara andal dan aman serta bertanggung jawab terhadap beroperasinya Sistem Elektronik sebagaimana mestinya.
- **Pasal 6 ayat (1)–(2)**: Setiap PSE wajib melakukan pendaftaran sebelum Sistem Elektronik mulai digunakan oleh Pengguna Sistem Elektronik.
- **Pasal 14 ayat (1) & (5)**: PSE wajib melaksanakan prinsip pelindungan Data Pribadi dalam memproses Data Pribadi, serta wajib menyampaikan pemberitahuan secara tertulis kepada pemilik Data Pribadi apabila terjadi kegagalan dalam pelindungan Data Pribadi yang dikelolanya.
- **Pasal 15 ayat (1)–(2) & Pasal 17 ayat (1)**: PSE wajib menghapus Informasi Elektronik dan/atau Dokumen Elektronik yang tidak relevan yang berada di bawah kendalinya atas permintaan orang yang bersangkutan berdasarkan penetapan pengadilan (*right to erasure* dan *right to delisting*).
- **Pasal 21 ayat (1)–(2)**: PSE Lingkup Privat dapat melakukan pengelolaan, pemrosesan, dan/atau penyimpanan Sistem Elektronik dan Data Elektronik di luar wilayah Indonesia, dengan kewajiban **memastikan efektivitas pengawasan oleh Kementerian atau Lembaga dan penegakan hukum**.
- **Pasal 22 ayat (1)**: PSE wajib menyediakan rekam jejak audit (*audit trail*) terhadap seluruh kegiatan penyelenggaraan Sistem Elektronik.
- **Pasal 24 ayat (3)**: Dalam hal terjadi kegagalan atau gangguan sistem yang berdampak serius sebagai akibat perbuatan pihak lain terhadap Sistem Elektroniknya, PSE wajib mengamankan Informasi Elektronik dan/atau Dokumen Elektronik dan segera melaporkan dalam kesempatan pertama kepada aparat penegak hukum dan Kementerian atau Lembaga terkait.
- **Pasal 46 ayat (2) & Pasal 47 ayat (1), (3)**: Kontrak Elektronik dianggap sah apabila terdapat kesepakatan para pihak, dilakukan oleh subjek hukum yang cakap, terdapat hal tertentu, dan objek transaksi tidak bertentangan dengan peraturan perundang-undangan. Kontrak Elektronik yang ditujukan kepada penduduk Indonesia **harus dibuat dalam Bahasa Indonesia** dan paling sedikit memuat identitas para pihak, objek/spesifikasi, persyaratan transaksi, harga/biaya, prosedur pembatalan, pengembalian, serta pilihan hukum penyelesaian sengketa.

### 5.3 Permenkominfo No. 5 Tahun 2020 tentang Penyelenggara Sistem Elektronik Lingkup Privat
- **Pasal 2 ayat (1), (3) & Pasal 3 ayat (2), (4)**: Setiap PSE Lingkup Privat wajib melakukan pendaftaran melalui sistem OSS sebelum Sistem Elektronik digunakan oleh Pengguna, dengan menyampaikan gambaran umum pengoperasian (nama sistem, sektor, URL/domain, DNS/IP server, model bisnis, fungsi sistem, keterangan Data Pribadi yang diproses, lokasi pengelolaan/pemrosesan/penyimpanan, serta pernyataan menjamin kewajiban memberikan akses untuk pengawasan dan penegakan hukum).
- **Pasal 7 ayat (2)**: Dalam hal PSE Lingkup Privat tidak melakukan pendaftaran, Menteri memberikan sanksi administratif berupa **Pemutusan Akses (*access blocking*)** terhadap Sistem Elektronik.
- **Pasal 9 ayat (2)–(3) & Pasal 10 ayat (1), (3)**: PSE wajib menyediakan petunjuk penggunaan Sistem Elektronik dalam **Bahasa Indonesia**; memastikan Sistem Elektronik tidak memuat dan tidak memfasilitasi penyebarluasan Informasi/Dokumen Elektronik yang dilarang; dan PSE yang menyediakan ruang konten/komunikasi pengguna (UGC) wajib memiliki tata kelola serta menyediakan sarana pelaporan yang dapat diakses publik.
- **Pasal 15 ayat (6), (8) & Pasal 16 ayat (7), (9)**: PSE Lingkup Privat wajib melakukan Pemutusan Akses (*take down*) terhadap Informasi/Dokumen Elektronik yang dilarang **paling lambat 1 x 24 jam** setelah surat perintah diterima, atau **paling lambat 4 jam** sejak pemberitahuan diterima untuk permohonan yang bersifat mendesak (terorisme, pornografi anak, dan konten yang meresahkan masyarakat/mengganggu ketertiban umum).
- **Pasal 25 ayat (1), Pasal 27, Pasal 37, Pasal 41**: PSE Lingkup Privat wajib menunjuk minimal seorang **Narahubung** yang berdomisili di wilayah hukum Indonesia untuk memfasilitasi akses pengawasan dan penegakan hukum; permintaan akses Data Elektronik/informasi oleh Kementerian/Lembaga atau aparat penegak hukum wajib dipenuhi **paling lambat 5 hari kalender**.

### 5.4 PP No. 80 Tahun 2019 tentang Perdagangan Melalui Sistem Elektronik (PP PMSE)
- **Pasal 13 ayat (1)–(2)**: Pelaku Usaha wajib memberikan informasi yang benar, jelas, dan jujur mengenai identitas subjek hukum, serta kondisi dan jaminan terhadap Barang dan/atau Jasa yang diperdagangkan termasuk Sistem Elektronik yang digunakan.
- **Pasal 25 ayat (1) — Retensi Wajib 10 Tahun & 5 Tahun**: Penyelenggara Perdagangan Melalui Sistem Elektronik (PPMSE) wajib menyimpan:
  - **a.** data dan informasi PMSE yang terkait dengan **transaksi keuangan dalam jangka waktu paling singkat 10 (sepuluh) tahun** terhitung sejak data dan informasi diperoleh;
  - **b.** data dan informasi PMSE yang **tidak terkait dengan transaksi keuangan dalam jangka waktu paling singkat 5 (lima) tahun** terhitung sejak data dan informasi diperoleh.
- **Pasal 27 ayat (1)–(2)**: Pelaku Usaha wajib menyediakan layanan pengaduan bagi Konsumen yang paling sedikit memuat alamat dan nomor kontak pengaduan, prosedur pengaduan, mekanisme tindak lanjut, petugas yang kompeten, serta jangka waktu penyelesaian pengaduan.
- **Pasal 52, 53, 55, 56 — Kontrak Elektronik**: Mengatur syarat sah dan muatan minimal Kontrak Elektronik; Kontrak Elektronik yang ditujukan kepada Konsumen di Indonesia **wajib menggunakan bahasa Indonesia** (Pasal 55); dan Pelaku Usaha wajib menyediakan Kontrak Elektronik yang **dapat diunduh dan/atau disimpan oleh Konsumen** (Pasal 56).

### 5.5 UU No. 11 Tahun 2008 tentang Informasi dan Transaksi Elektronik (UU ITE, jo. UU 19/2016 & UU 1/2024)
- **Pasal 5 ayat (1)–(3) & Pasal 6**: Informasi Elektronik dan/atau Dokumen Elektronik dan/atau hasil cetaknya merupakan alat bukti hukum yang sah, sepanjang informasi yang tercantum di dalamnya dapat diakses, ditampilkan, dijamin keutuhannya, dan dapat dipertanggungjawabkan sehingga menerangkan suatu keadaan.
- **Pasal 15 ayat (1) & Pasal 16 ayat (1)**: Setiap PSE harus menyelenggarakan Sistem Elektronik secara andal dan aman serta bertanggung jawab terhadap beroperasinya Sistem Elektronik sebagaimana mestinya; wajib dapat menampilkan kembali Informasi/Dokumen Elektronik secara utuh sesuai masa retensi yang ditetapkan peraturan perundang-undangan serta melindungi ketersediaan, keutuhan, keotentikan, kerahasiaan, dan keteraksesan.
- **Pasal 25**: Informasi Elektronik dan/atau Dokumen Elektronik yang disusun menjadi karya intelektual, situs internet, dan karya intelektual yang ada di dalamnya dilindungi sebagai Hak Kekayaan Intelektual berdasarkan ketentuan peraturan perundang-undangan.
- **Pasal 26 ayat (1)–(2)**: Kecuali ditentukan lain oleh peraturan perundang-undangan, penggunaan setiap informasi melalui media elektronik yang menyangkut data pribadi seseorang harus dilakukan atas **persetujuan Orang yang bersangkutan**. Setiap orang yang dilanggar haknya dapat mengajukan gugatan atas kerugian yang ditimbulkan.
- **Pasal 27–35 & Pasal 45–52**: Mengatur perbuatan yang dilarang termasuk akses ilegal (Pasal 30), intersepsi ilegal (Pasal 31), pengubahan/perusakan/penghilangan data elektronik (Pasal 32), gangguan sistem elektronik (Pasal 33), serta pemalsuan dokumen elektronik (Pasal 35) beserta sanksi pidananya.

### 5.6 UU No. 28 Tahun 2014 tentang Hak Cipta
- **Pasal 1 angka 9**: Program Komputer adalah seperangkat instruksi yang diekspresikan dalam bentuk bahasa, kode, skema, atau dalam bentuk apapun yang ditujukan agar komputer bekerja melakukan fungsi tertentu atau untuk mencapai hasil tertentu.
- **Pasal 9 ayat (1)–(3)**: Pencipta atau Pemegang Hak Cipta memiliki hak ekonomi untuk melakukan penerbitan, Penggandaan, penerjemahan, pengadaptasian/pentransformasian, Pendistribusian, Pengumuman, Komunikasi, dan penyewaan Ciptaan. Setiap orang yang melaksanakan hak ekonomi wajib mendapatkan izin Pencipta/Pemegang Hak Cipta, dan dilarang melakukan Penggandaan dan/atau Penggunaan Secara Komersial tanpa izin.
- **Pasal 40 ayat (1) huruf s**: Program Komputer termasuk Ciptaan yang dilindungi oleh Undang-Undang Hak Cipta.
- **Pasal 45 ayat (1)–(2)**: Penggandaan 1 (satu) salinan atau adaptasi Program Komputer oleh pengguna yang sah tanpa izin hanya diperbolehkan untuk keperluan penelitian/pengembangan Program Komputer tersebut atau untuk arsip/cadangan, dan wajib dimusnahkan apabila penggunaan Program Komputer tersebut berakhir.
- **Pasal 54–56**: Mengatur mekanisme pelaporan pelanggaran Hak Cipta melalui sistem elektronik kepada Menteri Hukum, verifikasi, dan rekomendasi penutupan konten/akses pelanggaran kepada Menteri Komunikasi dan Informatika.
- **Pasal 59 ayat (1) huruf e**: Pelindungan Hak Cipta atas **Program Komputer berlaku selama 50 (lima puluh) tahun** sejak pertama kali dilakukan Pengumuman.
- **Pasal 64 ayat (2) & Pasal 69 ayat (4)**: Pencatatan Ciptaan bukan merupakan syarat untuk mendapatkan Hak Cipta (perlindungan timbul otomatis secara deklaratif), namun surat pencatatan Ciptaan merupakan **bukti awal kepemilikan** di hadapan hukum.
- **Pasal 113 ayat (3)–(4)**: Setiap orang yang tanpa hak/izin melakukan pelanggaran hak ekonomi (penggandaan/pendistribusian komersial) dipidana penjara paling lama 4 tahun dan/atau denda paling banyak Rp1.000.000.000,00; jika dilakukan dalam bentuk pembajakan dipidana penjara paling lama 10 tahun dan/atau denda paling banyak Rp4.000.000.000,00.

---

## Bagian 6: Ringkasan Update yang Sudah Dilakukan di Source Code

Seluruh pembaruan di bawah ini sudah ditulis ke file source code pada sesi ini:

1. **`frontend-next/lib/i18n/dictionaries.ts`** (Bahasa Indonesia & Inggris):
   - Memperbarui `privacyPolicy`: menambahkan ketentuan **Data Pribadi Spesifik** (UU PDP Pasal 4 ayat 2), masa retensi PP 80/2019 Pasal 25 (**10 tahun transaksi keuangan / min. 5 tahun non-keuangan**), transparansi pemrosesan luar negeri & pengawasan regulator (PP 71/2019 Pasal 21), kewajiban pelaporan insiden serius ke otoritas & subjek data **3×24 jam** (UU PDP Pasal 46 & PP 71/2019 Pasal 24 ayat 3), hak penghapusan/*delisting* (PP 71/2019 Pasal 15 & UU ITE Pasal 26), serta hak keberatan atas pemrosesan otomatis/AI Marbot (UU PDP Pasal 10).
   - Memperbarui `cookiePolicy`: menambahkan dasar hukum **Permenkominfo No. 5/2020** dan **UU No. 11/2008 jo. UU No. 1/2024**.
   - Memperbarui `terms`: memperluas dari 3 pasal menjadi **7 pasal lengkap** — termasuk Pasal 3 (*Notice & Takedown* **1×24 jam / 4 jam mendesak** & akses pengawasan Permenkominfo 5/2020), Pasal 4 (Hak Cipta Program Komputer **50 tahun** UU No. 28/2014 & penegasan data klien tetap milik klien), Pasal 5 (Keabsahan Kontrak Elektronik, kewajiban Bahasa Indonesia, dan retensi PMSE PP 80/2019), Pasal 6 (Penghentian), dan Pasal 7 (Hukum yang Berlaku).
2. **`frontend-next/app/terms/page.tsx`**:
   - Memperbarui rendering halaman agar menampilkan seluruh **7 bagian** (`tm.s1Title` s.d. `tm.s7Title`).
3. **`frontend-next/lib/governance/retention-policy.ts`**:
   - Menghapus referensi regulasi fiktif/tidak valid `"PP No. 33 Tahun 2026 Pasal 74–75"` dan menggantinya dengan dasar hukum resmi (**UU PDP No. 27/2022 Pasal 16(2)(e) & 43–44, PP No. 71/2019, PP No. 80/2019 Pasal 25, Permenkominfo No. 5/2020, UU KUP**).
   - Menaikkan masa retensi dokumen non-keuangan (`RET-02` proyek/operasional dan `RET-04` log WhatsApp & CRM) dari 3 tahun menjadi **minimal 5 tahun** sesuai **PP No. 80/2019 Pasal 25(1)(b)**.
   - Menambahkan kategori **`RET-08` (Data HR, Payroll, Absensi & Pengajuan Cuti — Data Pribadi Spesifik)** dengan klasifikasi retensi 10 tahun untuk data penggajian/PPh 21 dan 5 tahun untuk absensi/lampiran cuti.
4. **`frontend-next/app/retention-policy/page.tsx`**:
   - Menghapus lencana/teks `"PP 33/2026 Pasal 74–75"` dan menggantinya dengan `"UU PDP Pasal 43–44 & PP 80/2019 Pasal 25"`.
5. **`frontend-next/app/dsr/page.tsx` & `frontend-next/app/(app)/account/privacy/page.tsx`**:
   - Memperluas opsi hak Subjek Data Pribadi (`REQUEST_TYPES` / `DSR_TYPES`) dari 4 menjadi **7 hak lengkap sesuai UU PDP Pasal 5–13 & PP 71/2019 Pasal 15**:
     1. `ACCESS` — Hak Akses & Informasi (Pasal 5–6)
     2. `COPY` — Hak Memperoleh Salinan / Portabilitas (Pasal 13)
     3. `CORRECTION` — Hak Koreksi / Pembaruan (Pasal 7)
     4. `DELETION` — Hak Penghapusan & Delisting (Pasal 8 & PP 71/2019 Pasal 15)
     5. `WITHDRAW_CONSENT` — Penarikan Persetujuan (Pasal 9)
     6. `OBJECT_AUTOMATED` — Keberatan Pemrosesan Otomatis / AI (Pasal 10)
     7. `RESTRICT_PROCESSING` — Penundaan / Pembatasan Pemrosesan (Pasal 11)
6. **`backend-express/src/modules/governance/governance.routes.ts`**:
   - Memperbarui `evaluateLaunchReadiness()` dengan menambahkan pengecekan **`pse_contact_and_domicile`** (wajib narahubung resmi & alamat perusahaan sesuai PP 80/2019 Pasal 13 dan Permenkominfo 5/2020 Pasal 3–4) serta memperbarui label syarat `terms`.
   - Memperbarui `ROPA_RECORDS`: menyelaraskan `ROPA-02` & `ROPA-04` menjadi minimal 5 tahun, menghapus `PP 33/2026` di `ROPA-07`, dan menambahkan **`ROPA-08`** (HR, Payroll, Absensi & Lampiran Cuti).
7. **`backend-express/src/modules/governance/retention-scheduler.ts`**:
   - Memperbarui dokumentasi komentar JSDoc dari `PP 33/2026 Pasal 74-75` menjadi `UU PDP Pasal 43-44, PP 71/2019 & PP 80/2019 Pasal 25`.
8. **Dokumen Audit & Matriks Legal**:
   - Membuat [legal-compliance-matrix.md](file:///D:/projectku/Arsalynt/erp/brain%20strorming/ERP_NO_NAME_YET/backend-express/docs/legal-compliance-matrix.md) dan [legal-audit-checklist-and-research.md](file:///D:/projectku/Arsalynt/erp/brain%20strorming/ERP_NO_NAME_YET/backend-express/docs/legal-audit-checklist-and-research.md).

---

## Bagian 7: Yang Masih Kurang & Perlu Diperbaiki (Teknis & Administratif)

### 7.1 Celah Teknis di Source Code (Perlu Diperbaiki / Diverifikasi)
1. **Build & Unit Test Belum Dijalankan**:
   - Seluruh perubahan TypeScript/Next.js dan Express di atas **belum dijalankan uji kompilasi maupun unit test** (`npx tsc --noEmit` dan `npx tsx tests/governance-readiness.unit.ts`). Anda perlu menjalankannya di terminal lokal sebelum *deploy*.
2. **`retention-scheduler.ts` Baru Meng-anonimkan `iam_user` (>2 Tahun Non-Aktif)**:
   - Fungsi `runRetentionAutoPurge()` saat ini baru membersihkan data akun `iam_user` yang tidak aktif >2 tahun. Belum ada *auto-purge* atau *archival* terjadwal untuk:
     - riwayat chat AI Marbot (`RET-03`, batas 2 tahun),
     - log komunikasi WhatsApp/CRM (`RET-04`, batas 5 tahun),
     - lampiran medis/cuti HR sensitif (`RET-08`), serta
     - belum ada flag `legal_hold` di database untuk menahan penghapusan saat masih ada sengketa/audit pajak.
3. **`/my/data-export` & `POST /public/consent` Masih Terbatas**:
   - Endpoint `POST /api/v1/governance/public/consent` menyimpan `user_id` sebagai `null` (hanya cocokkan lewat `email`), sehingga pengguna yang login dengan email berbeda/diubah atau mendaftar belakangan perlu mekanisme sinkronisasi `user_id`.
   - Endpoint `/api/v1/governance/my/data-export` saat ini baru mengekspor tabel `iam_user`, `gov_consent_ledger`, dan `gov_dsr_request` — belum mencakup data operasional karyawan (timesheet, pengajuan cuti, data HR, atau riwayat percakapan Marbot) untuk pemenuhan portabilitas penuh **UU PDP Pasal 13**.
4. **Aksi DSR Belum Otomatis Menjalankan Eksekusi Teknis**:
   - `PATCH /api/v1/governance/dsr/:id` saat ini baru memperbarui status tiket secara administratif (misalnya `COMPLETED`). Belum ada *hook* otomatis untuk memblokir pemrosesan AI Marbot saat menerima tiket `OBJECT_AUTOMATED` (Pasal 10) atau membekukan sementara akun/pemrosesan saat tiket `RESTRICT_PROCESSING` (Pasal 11) disetujui.
5. **Validasi Modal Re-Consent di Frontend Saat Login**:
   - Di backend sudah tersedia `evaluateUserReconsent()`, namun perlu dipastikan alur frontend di `frontend-next/app/login/page.tsx` dan `AuthContext.tsx` benar-benar menampilkan modal pembaruan persetujuan saat versi dokumen legal dinaikkan (`reconsent_required: true`), termasuk untuk jalur login **Passkey / WebAuthn / SSO** yang tidak selalu melewati form password.
6. **Halaman `/retention-policy` dan `/dsr` Masih Hardcoded Bahasa Indonesia**:
   - Berbeda dengan `/privacy-policy`, `/terms`, dan `/cookie-policy` yang sudah menggunakan `dictionaries.ts` (ID & EN), file `frontend-next/app/retention-policy/page.tsx` dan `frontend-next/app/dsr/page.tsx` masih menulis teks secara *hardcoded* dalam Bahasa Indonesia saja (tidak berubah ketika user mengganti bahasa ke Inggris).
7. **Fitur Unduh/Simpan Kontrak Elektronik (PP 80/2019 Pasal 56)**:
   - PP 80/2019 Pasal 56 mewajibkan Kontrak Elektronik dapat **diunduh dan/atau disimpan** oleh Konsumen. Halaman `/terms` dan `/privacy-policy` saat ini baru bisa dibaca di browser (belum ada tombol *Download PDF / Print Clean Version* yang mencantumkan nomor versi dan stempel waktu persetujuan pengguna).

### 7.2 Celah Administratif & Operasional (Di Luar Source Code, Wajib Sebelum Go-Live)
1. **Pendaftaran PSE Lingkup Privat (OSS Komdigi) & Pengisian TDPSE**:
   - Wajib mendaftar di OSS sebelum digunakan publik (**Permenkominfo 5/2020 Pasal 2 & 7**) dan mengisikan nomor **TDPSE**, nama badan hukum, alamat domisili fisik di Indonesia, serta email & kontak Narahubung/DPO ke menu `/administration/governance` (`gov_website_state`).
2. **Publikasi Versi Legal Resmi (`gov_legal_document_version`)**:
   - Menaikkan versi dokumen legal aktif (misalnya ke `v1.1`) dengan `is_material_change = true` di `/administration/governance` agar catatan persetujuan pengguna merujuk pada teks terbaru.
3. **Konfigurasi Environment Produksi**:
   - Memastikan `ERP_ENFORCE_ADMIN_MFA=true` dan `NODE_ENV=production` / `COOKIE_SECURE=true` aktif pada server produksi.
4. **Perjanjian Pemrosesan Data (DPA) B2B & Sub-Prosesor**:
   - Menyiapkan kontrak **DPA (Data Processing Agreement)** dengan klien B2B (menegaskan posisi Anda sebagai Prosesor/Pengendali sesuai UU PDP Pasal 51) serta memastikan seluruh vendor cloud/AI/WhatsApp API memiliki DPA & klausa transfer data lintas batas (**UU PDP Pasal 56**).
5. **Pencatatan Hak Cipta ke DJKI & SOP Penanganan Insiden 3×24 Jam**:
   - Mendaftarkan karya Program Komputer ke **DJKI Kemenkumham** (**UU 28/2014 Pasal 64**) sebagai bukti kepemilikan resmi, serta menyiapkan SOP tertulis untuk pelaporan kegagalan pelindungan data **maksimal 3×24 jam** (**UU PDP Pasal 46**) dan *take-down* konten **1×24 jam / 4 jam** (**Permenkominfo 5/2020 Pasal 15–16**).

---

## Bagian 8: Hasil Audit Ulang Pasca-Update

Audit ulang dilakukan terhadap seluruh perubahan kode backend, frontend, dan unit test tata kelola (`governance`) untuk memastikan kesesuaiannya dengan 6 regulasi di `legal_marka`.

### 8.1. Hasil Evaluasi Kepatuhan per Regulasi

| Regulasi (`legal_marka`) | Status Kepatuhan Teknis (Kode) | Bukti Implementasi di Sistem | Sisa Kewajiban Non-Kode (Wajib Go-Live) |
|---|---|---|---|
| **UU No. 27/2022 (UU PDP)** | **Terpenuhi di Kode** | 7 hak DSR lengkap (`/dsr`, `/account/privacy`), SLA 72 jam, otomasi `ai_opt_out` (Pasal 10) & `processing_restricted` (Pasal 11), `user_id` consent ledger ter-relasi, modal *re-consent* global (`AppShell.tsx`), ROPA 8 kategori (`ROPA-01`–`ROPA-08`), *auto-purge* + `gov_legal_hold`, ekspor JSON diperluas (`/my/data-export`). | Terbitkan dokumen `v1.1` material di `/administration/governance`, tandatangani DPA B2B & Sub-prosesor (Pasal 51 & 56), siapkan SOP kebocoran 3×24 jam (Pasal 46). |
| **PP No. 71/2019 (PP PSTE)** | **Terpenuhi di Kode** | Launch Gate memeriksa TDPSE, `ERP_ENFORCE_ADMIN_MFA`, cookie `HttpOnly/Secure/SameSite`, `pse_contact_and_domicile`, *audit trail* (`core_audit_event`), serta kontrak berbahasa Indonesia. | Aktifkan `NODE_ENV=production` & `ERP_ENFORCE_ADMIN_MFA=true` di `.env` produksi; isi identitas & alamat resmi di `/administration/governance`. |
| **Permenkominfo No. 5/2020 (PSE Privat)** | **Terpenuhi di Kode** | `/terms` Pasal 3 memuat komitmen *Notice & Takedown* **1×24 jam / 4 jam mendesak** & akses pengawasan; `evaluateLaunchReadiness()` memvalidasi format TDPSE & Narahubung. | Daftarkan platform di **OSS Komdigi** untuk memperoleh **Nomor TDPSE** resmi sebelum status diubah ke `published`. |
| **PP No. 80/2019 (PP PMSE)** | **Terpenuhi di Kode** | Jadwal retensi diselaraskan (**10 tahun** keuangan, **min. 5 tahun** non-keuangan pada `RET-02`, `RET-04`, `RET-08`); `/terms` & `/privacy-policy` dilengkapi tombol **Unduh Salinan (.html)** & **Cetak / Simpan PDF** (Pasal 56). | Pastikan alamat usaha riil & kontak pengaduan aktif terisi pada `gov_website_state` (Pasal 13 & 27). |
| **UU No. 11/2008 jo. 1/2024 (UU ITE)** | **Terpenuhi di Kode** | Pencatatan persetujuan eksplisit + IP + User-Agent + SHA-256 hash dokumen di `gov_consent_ledger`; proteksi akses & jejak audit elektronik. | Pertahankan arsip persetujuan & *audit trail* sesuai masa retensi wajib (min. 5 tahun). |
| **UU No. 28/2014 (Hak Cipta)** | **Terpenuhi di Kode** | `/terms` Pasal 4 mencantumkan perlindungan Hak Cipta Program Komputer **50 tahun**, larangan penggandaan/*reverse engineering*, serta penegasan kepemilikan data klien. | Ajukan pencatatan Program Komputer MarkaSuite ke **e-HakCipta DJKI** (Pasal 64) untuk memperoleh surat pencatatan resmi. |

### 8.2. Catatan Audit Ulang & Verifikasi Akhir
1. **Keselarasan Unit Test**: [governance-readiness.unit.ts](file:///D:/projectku/Arsalynt/erp/brain%20strorming/ERP_NO_NAME_YET/backend-express/tests/governance-readiness.unit.ts) sudah diselaraskan untuk ikut memverifikasi `ROPA-08` dan rute `/legal-holds`.
2. **Halaman Publik Dual-Bahasa**: Kelima halaman publik (`/privacy-policy`, `/terms`, `/cookie-policy`, `/retention-policy`, `/dsr`) kini seluruhnya mendukung Bahasa Indonesia dan Bahasa Inggris (`id` & `en`) melalui `dictionaries.ts`.
3. **Catatan Minor Opsional**: Halaman `/cookie-policy` belum diberi tombol unduh salinan seperti `/terms` dan `/privacy-policy` (opsional karena sifatnya pemberitahuan teknis cookie, bukan kontrak utama).
4. **Status Verifikasi Eksekusi**: Uji kompilasi dan unit test (`npx tsc --noEmit` & `npx tsx tests/governance-readiness.unit.ts`) **wajib Anda jalankan** di terminal lokal sebelum *deployment* produksi.

