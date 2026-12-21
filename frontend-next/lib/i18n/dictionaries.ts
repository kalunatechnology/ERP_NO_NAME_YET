import type { Locale } from "./config";

/**
 * Kamus dual-bahasa terstruktur (Single Source of Truth) untuk Marka+.
 *
 * Aturan ketat anti-campur bahasa:
 * 1. Tipe `Dictionary` diturunkan dari `idDictionary` dan dipaksakan pada `enDictionary`
 *    sehingga setiap key wajib ada pada kedua bahasa (compile-time guarantee).
 * 2. Kamus `id` wajib menggunakan Bahasa Indonesia baku dan konsisten tanpa istilah Inggris
 *    yang tidak perlu.
 * 3. Kamus `en` wajib menggunakan Bahasa Inggris profesional tanpa istilah Indonesia.
 */
const idDictionary = {
  common: {
    language: "Bahasa",
    indonesian: "Indonesia",
    english: "Inggris",
    selectLanguageAria: "Pilih bahasa",
    backToLogin: "Kembali ke Masuk",
    backToDashboard: "Kembali ke Dasbor",
    reload: "Muat Ulang",
    save: "Simpan",
    saving: "Menyimpan...",
    cancel: "Batal",
    delete: "Hapus",
    edit: "Ubah",
    view: "Lihat",
    close: "Tutup",
    add: "Tambah",
    loading: "Memuat...",
    noData: "Tidak ada data",
    active: "Aktif",
    inactive: "Tidak Aktif",
    restrictedAccess: "Akses Terbatas",
    pendingRegistration: "Dalam Proses Registrasi Komdigi",
  },
  nav: {
    menu: "Menu",
    recentlyOpened: "Baru Dibuka",
    home: "Beranda",
    dashboard: "Dasbor",
    projects: "Proyek",
    tasks: "Tugas",
    finance: "Keuangan",
    sales: "Penjualan",
    crm: "Hubungan Pelanggan",
    procurement: "Pengadaan",
    inventory: "Persediaan",
    assets: "Aset",
    hr: "Sumber Daya Manusia",
    reports: "Laporan",
    settings: "Pengaturan",
    administration: "Administrasi",
    governance: "Tata Kelola & Legal",
    dataExplorer: "Penjelajah Data",
  },
  topbar: {
    selectCompany: "Pilih Perusahaan",
    companyUnavailable: "Perusahaan tidak tersedia",
    quickSearchPlaceholder: "Cari data, proyek, menu...",
    openAttendance: "Buka laporan kehadiran",
    openNotifications: "Buka notifikasi dan linimasa tim",
    changePasswordProfile: "Ubah Kata Sandi & Profil",
    logout: "Keluar",
  },
  legalLinks: {
    privacyPolicy: "Kebijakan Privasi",
    terms: "Syarat & Ketentuan",
    cookiePolicy: "Kebijakan Kuki",
    retentionPolicy: "Kebijakan Masa Retensi",
    dsrForm: "Ajukan Hak Subjek Data",
    documentBadgePrefix: "Dokumen Legal MarkaSuite",
    versionLabel: "Versi",
    effectiveSinceLabel: "Berlaku sejak",
    controllerLabel: "Pengendali Data",
    operatorLabel: "Penyelenggara",
    dpoLabel: "PPDP/DPO",
    tdpseLabel: "Nomor TDPSE",
    legalAddressLabel: "Alamat Badan Hukum",
    downloadCopy: "Unduh Salinan",
    printSavePdf: "Cetak / Simpan PDF",
    downloadedAtLabel: "Diunduh pada",
  },
  privacyPolicy: {
    title: "Kebijakan Privasi (Pemberitahuan Privasi UU PDP)",
    introBeforeEntity:
      "Dokumen ini disusun sesuai Undang-Undang Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi (UU PDP) (khususnya Pasal 4, 20, 21, 46, 51, dan 56), PP Nomor 71 Tahun 2019 (PP PSTE), PP Nomor 80 Tahun 2019 (PP PMSE), Permenkominfo Nomor 5 Tahun 2020 tentang PSE Lingkup Privat, serta UU Nomor 11 Tahun 2008 tentang Informasi dan Transaksi Elektronik sebagaimana telah beberapa kali diubah terakhir dengan UU Nomor 1 Tahun 2024 (UU ITE). Kebijakan ini berlaku bagi seluruh pengguna platform MarkaSuite yang diselenggarakan oleh",
    introDpoPrefix: "dengan kontak resmi Pejabat Pelindungan Data Pribadi (PPDP):",
    s1Title: "1. Legalitas / Dasar Pemrosesan Data Pribadi (Pasal 20 UU PDP)",
    s1Body:
      "Pemrosesan Data Pribadi dilakukan berdasarkan dasar hukum yang sah meliputi: (a) pelaksanaan perjanjian/kontrak layanan ERP dengan perusahaan penyewa Anda, (b) pemenuhan kewajiban hukum (perpajakan, akuntansi, dan audit sistem elektronik), (c) pemenuhan kepentingan sah yang terukur untuk keamanan sistem, serta (d) persetujuan eksplisit yang sah dan dapat ditarik kembali untuk fitur atau komunikasi opsional.",
    s2Title: "2. Peran Pengendali & Prosesor Data Pribadi (Pasal 51 UU PDP)",
    s2BodyPrefix:
      "Untuk data akun platform, keamanan autentikasi, catatan persetujuan, dan pengajuan hak subjek data,",
    s2BodyMiddle:
      "bertindak sebagai Pengendali Data Pribadi. Untuk data operasional karyawan, proyek, pelanggan, dan transaksi yang diinput oleh Perusahaan Penyewa, Perusahaan Penyewa bertindak sebagai Pengendali Data Pribadi sedangkan",
    s2BodySuffix:
      "bertindak sebagai Prosesor Data Pribadi yang memproses data semata-mata sesuai instruksi sah berdasarkan Perjanjian Pemrosesan Data.",
    s3Title: "3. Tujuan Pemrosesan Data Pribadi",
    s3Body:
      "Autentikasi akun, otorisasi akses berbasis modul dan peran, pengelolaan operasional proyek, penjualan, keuangan, pengadaan, dan persediaan, pencatatan jejak audit keamanan, pencegahan penyalahgunaan sistem, serta pemenuhan kewajiban pelaporan resmi.",
    s4Title: "4. Jenis, Relevansi & Rincian Data Pribadi yang Dikumpulkan",
    s4Body:
      "Kami menerapkan prinsip minimisasi data dan hanya mengumpulkan: (a) Data Pribadi Umum berupa identitas akun yang Anda masukkan atau diberikan oleh Administrator Perusahaan Anda (nama lengkap, alamat surel kerja, nomor telepon bisnis, jabatan, unit/departemen), (b) Data Pribadi Spesifik sesuai Pasal 4 ayat (2) UU PDP apabila perusahaan mengaktifkan modul SDM/Penggajian (data keuangan pribadi/gaji, nomor rekening, NPWP, serta dokumen pendukung cuti/sakit yang dilindungi enkripsi dan pembatasan akses ketat), (c) data keamanan sesi dan teknis otomatis (sandi terenkripsi, status autentikasi ganda, catatan autentikasi, alamat IP, informasi peramban, dan kuki sesi esensial), serta (d) data transaksi bisnis sesuai modul yang diaktifkan perusahaan Anda. Platform ini ditujukan bagi pengguna korporasi/profesional dewasa dan tidak ditujukan untuk anak di bawah umur (Pasal 25 UU PDP).",
    s5Title: "5. Jangka Waktu Pemrosesan & Retensi Data",
    s5BodyPrefix:
      "Pemrosesan berlangsung selama masa berlakunya perjanjian langganan perusahaan Anda. Data akun disimpan selama akun aktif dan hingga 2 tahun setelah penonaktifan untuk keperluan audit; catatan audit keamanan dan data transaksi non-keuangan disimpan minimal 5 tahun (Pasal 25 ayat 1 huruf b PP 80/2019); sedangkan dokumen faktur, buku besar, penggajian, dan perpajakan disimpan minimal 10 tahun sesuai Pasal 25 ayat 1 huruf a PP 80/2019 dan UU KUP. Rincian lengkap tersedia pada",
    s6Title: "6. Lokasi Penyimpanan & Transfer Data Lintas Negara (Pasal 56 UU PDP & Pasal 21 PP 71/2019)",
    s6BodyPrefix: "Infrastruktur utama platform beroperasi pada wilayah",
    s6BodyMiddle:
      "Dalam penyelenggaraan layanan, penyelenggara dapat memproses atau mentransfer Data Pribadi melalui penyedia infrastruktur pihak ketiga di luar wilayah Indonesia apabila relevan, meliputi: (a) penyedia layanan komputasi awan dan basis data terkelola (Hostinger, Vercel, Supabase pada wilayah Asia-Pasifik/Global), (b) penyedia gerbang kecerdasan buatan untuk asisten Marbot (OpenRouter / Google Gemini / OpenAI di Amerika Serikat apabila fitur diaktifkan), serta (c) Meta WhatsApp Cloud API apabila perusahaan mengaktifkan integrasi pesan pelanggan.",
    s6BodyProtection:
      "Sesuai Pasal 56 UU PDP dan Pasal 21 PP 71/2019, setiap pengelolaan dan transfer lintas negara tetap menjamin efektivitas pengawasan dan penegakan hukum di Indonesia serta dilindungi melalui: (i) Perjanjian Pemrosesan Data dan klausul kontraktual standar yang mewajibkan kerahasiaan, larangan pelatihan model kecerdasan buatan atas data pelanggan, serta pelaporan insiden awal di bawah 72 jam; (ii) enkripsi transmisi (TLS/HTTPS) dan enkripsi penyimpanan (AES-256-GCM); serta (iii) prinsip minimisasi data dan persetujuan eksplisit Anda.",
    s7Title: "7. Keamanan Data & Pemberitahuan Kegagalan Pelindungan Data (Pasal 46 UU PDP & Pasal 24 PP 71/2019)",
    s7BodyPrefix:
      "Kami menerapkan langkah pengamanan teknis dan organisasional meliputi enkripsi TLS/HTTPS, kuki sesi aman (HttpOnly/Secure/SameSite), pengacakan kata sandi kuat, autentikasi ganda wajib bagi Administrator, isolasi data antar-perusahaan, pembatasan percobaan masuk, serta pencatatan audit. Apabila terjadi kegagalan pelindungan Data Pribadi (insiden kebocoran data) atau gangguan sistem serius,",
    s7BodySuffix:
      "wajib menyampaikan pemberitahuan tertulis paling lambat 3x24 jam kepada Subjek Data Pribadi terdampak dan lembaga pelindungan data pribadi yang berwenang (serta melaporkan pada kesempatan pertama kepada kementerian/lembaga terkait dan aparat penegak hukum sesuai Pasal 24 ayat 3 PP 71/2019), mencakup jenis data yang terungkap, kronologi kejadian, serta upaya penanganan dan pemulihan.",
    s8Title: "8. Hak Subjek Data Pribadi (Tenggat 3x24 Jam), Delisting & Pengaduan",
    s8BodyPrefix:
      "Sesuai Pasal 5 sampai Pasal 15 UU PDP, Pasal 15 PP 71/2019, dan Pasal 26 UU ITE, Anda berhak memperoleh informasi, melengkapi/memperbarui/memperbaiki kesalahan data, mengakses dan memperoleh salinan data, mengakhiri pemrosesan/menghapus data (termasuk penghapusan informasi elektronik yang tidak relevan/delisting), menarik kembali persetujuan opsional, mengajukan keberatan atas pengambilan keputusan/pemrosesan otomatis termasuk asisten AI (Pasal 10 UU PDP), serta menunda atau membatasi pemrosesan secara proporsional. Permintaan dapat diajukan melalui",
    s8BodyMiddle: "atau surel resmi PPDP ke",
    s8BodySuffix:
      "Setiap permintaan yang terverifikasi diproses dalam tenggat paling lambat 3x24 jam. Apabila terdapat keberatan atau sengketa, Anda juga berhak menempuh penyelesaian sengketa sesuai ketentuan hukum Republik Indonesia.",
    s9Title: "9. Perubahan Kebijakan Privasi & Persetujuan Ulang (Pasal 21 ayat 2 UU PDP)",
    s9BodyPrefix:
      "Apabila terdapat perubahan material terhadap tujuan, jenis data, pihak penerima, atau mekanisme pemrosesan dalam Kebijakan Privasi ini,",
    s9BodySuffix:
      "akan memberitahukan perubahan tersebut sebelum mulai berlaku dan meminta persetujuan ulang Anda secara eksplisit saat Anda mengakses sistem.",
  },
  cookiePolicy: {
    title: "Pemberitahuan Kuki & Penyimpanan Peramban",
    introBeforeEntity: "Pemberitahuan ini disusun oleh",
    introAfterEntity:
      "sesuai UU PDP Nomor 27 Tahun 2022 (Pasal 20 & 21), PP Nomor 71 Tahun 2019 (PP PSTE), Permenkominfo Nomor 5 Tahun 2020, dan UU Nomor 11 Tahun 2008 tentang ITE sebagaimana diubah terakhir dengan UU Nomor 1 Tahun 2024 untuk menjelaskan secara transparan penggunaan kuki dan penyimpanan lokal peramban pada platform MarkaSuite.",
    s1Title: "1. Kuki Sesi Esensial (Wajib untuk Operasional)",
    s1Body:
      "MarkaSuite hanya menggunakan kuki esensial yang mutlak diperlukan untuk autentikasi, otorisasi peran, dan keamanan sesi (dasar hukum: pelaksanaan perjanjian layanan dan keamanan sistem elektronik):",
    tableName: "Nama",
    tablePurpose: "Tujuan",
    tableSecurity: "Atribut Keamanan",
    tableDuration: "Masa Berlaku",
    accessTokenPurpose: "Validasi identitas sesi aktif ke peladen API",
    accessTokenDuration: "24 jam",
    refreshTokenPurpose: "Pembaruan sesi terenkripsi tanpa masuk ulang berulang kali",
    refreshTokenDuration: "7 hari / hingga Keluar",
    erpSessionPurpose: "Penanda status sesi non-sensitif untuk navigasi halaman masuk/dasbor",
    erpSessionDuration: "Mengikuti sesi / hingga Keluar",
    localeCookiePurpose: "Menyimpan pilihan bahasa antarmuka Anda (Indonesia atau Inggris)",
    localeCookieDuration: "1 tahun",
    s2Title: "2. Penyimpanan Preferensi Lokal Peramban",
    s2Body:
      "Preferensi antarmuka non-sensitif (seperti status buka/tutup bilah sisi, konteks perusahaan aktif, pilihan bahasa, dan tampilan penyaring kerja) disimpan di penyimpanan lokal peramban perangkat Anda untuk kelancaran navigasi dan otomatis dibersihkan saat Anda keluar. Kami tidak menyimpan kata sandi atau kunci rahasia yang dapat dibaca skrip di luar mekanisme keamanan sesi.",
    s3Title: "3. Tanpa Kuki Iklan & Pelacakan Lintas Situs Pihak Ketiga",
    s3Body:
      "MarkaSuite tidak menanam kuki pemasaran, iklan bertarget, maupun pelacak perilaku lintas situs pihak ketiga. Apabila di masa mendatang terdapat penambahan kuki non-esensial (seperti analitik opsional), sistem akan meminta persetujuan eksplisit Anda terlebih dahulu sesuai UU PDP.",
    s4Title: "4. Pengaturan & Penolakan Kuki oleh Pengguna",
    s4Body:
      "Anda dapat menghapus atau memblokir kuki kapan saja melalui pengaturan privasi peramban Anda (Chrome, Edge, Safari, Firefox) atau dengan menekan tombol Keluar untuk mengakhiri seluruh sesi aktif. Harap diperhatikan bahwa menonaktifkan kuki sesi esensial akan menyebabkan fungsi masuk dan akses dasbor ERP tidak dapat bekerja dengan semestinya.",
    s5Title: "5. Perubahan Kebijakan & Kontak Pengaduan",
    s5BodyPrefix:
      "Setiap perubahan material atas Kebijakan Kuki ini akan diumumkan melalui pembaruan versi dokumen pada platform. Pertanyaan atau pengaduan terkait penggunaan kuki dan privasi dapat disampaikan kepada",
    s5BodyMiddle: "melalui surel",
    s5BodySuffix: "atau melalui",
  },
  terms: {
    title: "Syarat & Ketentuan Layanan",
    s1Title: "1. Ruang Lingkup Layanan",
    s1BodyPrefix:
      "MarkaSuite adalah sistem perangkat lunak Perencanaan Sumber Daya Perusahaan (ERP) berbasis komputasi awan yang disediakan oleh",
    s1BodySuffix:
      "untuk pengelolaan proyek, hubungan pelanggan, keuangan, persediaan, dan pelaporan manajemen perusahaan.",
    s2Title: "2. Kelayakan & Keamanan Akun",
    s2Body:
      "Akun pengguna hanya dibuat melalui undangan resmi oleh Administrator Perusahaan atau Super Administrator. Pengguna wajib menjaga kerahasiaan kredensial, tidak membagikan akun kepada pihak lain, dan mengaktifkan Autentikasi Ganda apabila diwajibkan.",
    s3Title: "3. Penggunaan yang Dilarang & Tata Kelola Konten (UU ITE & Permenkominfo 5/2020)",
    s3Body:
      "Pengguna dilarang melakukan akses tidak sah, penyalahgunaan API, pengambilan data otomatis tanpa izin, pengunggahan konten melanggar hukum (UU No. 11 Tahun 2008 jo. UU No. 1 Tahun 2024 tentang ITE dan Pasal 9 Permenkominfo No. 5 Tahun 2020), maupun tindakan yang mengganggu integritas data dan ketersediaan sistem. Sesuai Pasal 14–15 Permenkominfo No. 5 Tahun 2020, Penyelenggara menyediakan saluran pelaporan dan wajib menindaklanjuti perintah pemutusan akses konten yang dilarang paling lambat 1x24 jam (atau 4 jam untuk konten mendesak) serta bekerja sama dalam akses pengawasan dan penegakan hukum yang sah (Pasal 21–36 Permenkominfo No. 5 Tahun 2020).",
    s4Title: "4. Hak Kekayaan Intelektual & Hak Cipta Program Komputer (UU No. 28 Tahun 2014)",
    s4Body:
      "Seluruh program komputer MarkaSuite, kode sumber, arsitektur basis data, antarmuka pengguna, merek, logo, dan dokumentasi merupakan ciptaan yang dilindungi Undang-Undang Nomor 28 Tahun 2014 tentang Hak Cipta (Pasal 40 ayat 1 huruf s dan Pasal 59) milik Penyelenggara. Perusahaan Penyewa memperoleh lisensi terbatas, non-eksklusif, dan tidak dapat dipindahtangankan semata-mata untuk operasional internal selama masa langganan aktif. Pengguna dilarang menggandakan, memodifikasi, melakukan rekayasa balik (reverse engineering), dekompilasi, atau mendistribusikan ulang perangkat lunak tanpa izin tertulis (Pasal 9 & Pasal 113 UU Hak Cipta). Seluruh data bisnis dan dokumen yang diunggah Perusahaan Penyewa tetap sepenuhnya menjadi hak milik Perusahaan Penyewa. Laporan dugaan pelanggaran Hak Cipta dapat disampaikan ke kontak resmi di bawah sesuai Pasal 54–56 UU Hak Cipta.",
    s5Title: "5. Kontrak Elektronik, Transaksi & Layanan Pengaduan (PP No. 80 Tahun 2019 & PP No. 71 Tahun 2019)",
    s5Body:
      "Persetujuan elektronik atas Syarat & Ketentuan ini serta perjanjian berlangganan memiliki kekuatan hukum yang sah dan mengikat sebagai Kontrak Elektronik (Pasal 46–48 PP 71/2019 & Pasal 52–53 PP 80/2019). Informasi spesifikasi modul, skema langganan, pembayaran, pembatalan, dan penghentian layanan disampaikan secara transparan sebelum transaksi disepakati. Sesuai Pasal 25 PP 80/2019, bukti transaksi elektronik keuangan disimpan minimal 10 tahun dan transaksi non-keuangan minimal 5 tahun. Layanan pengaduan pengguna/konsumen dilayani melalui kontak resmi Penyelenggara.",
    s6Title: "6. Penghentian & Pembatasan Layanan",
    s6Body:
      "Administrator atau Penyelenggara berhak menangguhkan atau menonaktifkan akses akun apabila ditemukan pelanggaran keamanan, pelanggaran Hak Cipta, pengunggahan konten dilarang, percobaan akses berulang yang mencurigakan, atau berakhirnya penugasan pengguna pada perusahaan terkait.",
    s7Title: "7. Hukum yang Berlaku & Identitas PSE Lingkup Privat",
    s7BodyPrefix:
      "Syarat dan Ketentuan ini tunduk pada hukum Republik Indonesia (meliputi KUHPerdata, UU No. 11 Tahun 2008 jo. UU No. 1 Tahun 2024 tentang ITE, UU No. 27 Tahun 2022 tentang PDP, UU No. 28 Tahun 2014 tentang Hak Cipta, PP No. 71 Tahun 2019, PP No. 80 Tahun 2019, serta Permenkominfo No. 5 Tahun 2020). Pengaduan layanan, HKI, atau konten dilarang dapat disampaikan ke",
  },
  governance: {
    pageTitle: "Pusat Kendali Tata Kelola & Legal",
    pageSubtitle:
      "Kepatuhan UU PDP, Kesiapan Publikasi (TDPSE & Gerbang Legal), Antrean Hak Subjek Data 3x24 Jam, ROPA, dan Buku Besar Persetujuan.",
    loadingMessage: "Memuat Pusat Kendali Tata Kelola & Legal...",
    restrictedMessage:
      "Halaman Pusat Kendali Tata Kelola & Legal hanya tersedia khusus untuk Super Admin. Admin Perusahaan tidak memiliki kewenangan mengakses atau mengubah data legal platform.",
    cardWebsiteStatus: "Status Situs Web",
    cardReadyToPublish: "Siap dipublikasikan",
    cardActiveBlockersSuffix: "penghambat aktif",
    cardDsrQueue: "Antrean Hak Subjek Data (3x24 Jam)",
    cardTicketsSuffix: "Tiket",
    cardSlaBreachedSuffix: "tiket melewati tenggat",
    cardSlaSafe: "Seluruh tenggat aman",
    cardRopa: "Catatan Aktivitas Pemrosesan",
    cardActivitiesSuffix: "Aktivitas",
    cardRopaSubtitle: "Catatan Aktivitas Pemrosesan Data (ROPA)",
    cardConsentLedger: "Buku Besar Persetujuan",
    cardEntriesSuffix: "Catatan",
    cardConsentSubtitle: "100 entri persetujuan terbaru",
    tabReadiness: "Kesiapan Publikasi & Status Situs",
    tabLegalDocs: "Dokumen Legal",
    tabDsr: "Antrean Hak Subjek Data",
    tabRopa: "Catatan Pemrosesan (ROPA)",
    tabRetention: "Kebijakan Retensi",
    tabSso: "Masuk Tunggal Perusahaan (SSO)",
    tabConsents: "Buku Besar Persetujuan",
    checklistTitle: "Daftar Periksa Gerbang Publikasi",
    badgeReady: "Siap Publikasi",
    badgeNotReady: "Belum Siap Publikasi",
    blockerBannerTitle: "Penghambat Publikasi Aktif",
    blockerBannerBody:
      "Status tidak dapat diubah menjadi dipublikasikan sebelum seluruh syarat wajib di bawah ini terpenuhi.",
    mandatoryBlockerBadge: "SYARAT WAJIB",
    formTitle: "Pengaturan Status Situs & TDPSE",
    formSubtitle:
      "Perbarui identitas badan hukum, alamat resmi, kontak PPDP/DPO, nomor TDPSE, dan status publikasi portal.",
    fieldWebsiteStatus: "Status Situs Web",
    fieldLegalEntity: "Nama Badan Hukum",
    fieldLegalAddress: "Alamat Badan Hukum",
    fieldContactEmail: "Surel Kontak Resmi / PPDP",
    fieldPicName: "Nama Penanggung Jawab / PPDP",
    fieldTdpse: "Nomor TDPSE (Komdigi)",
    fieldDomain: "Domain Resmi (OSS)",
    fieldServerRegion: "Wilayah Peladen / Komputasi Awan",
    saveStateButton: "Simpan Status Situs",
    legalDocsPublishTitle: "Terbitkan Versi Dokumen Legal",
    legalDocsPublishSubtitle:
      "Terbitkan versi baru Kebijakan Privasi, Syarat & Ketentuan, atau Kebijakan Kuki. Centang perubahan material untuk mewajibkan persetujuan ulang pengguna.",
    legalDocsHistoryTitle: "Riwayat & Versi Aktif Dokumen Legal",
    legalDocsHistorySubtitle:
      "Daftar seluruh versi dokumen legal yang tersimpan di sistem beserta sidik jari SHA-256.",
    legalDocTypeLabel: "Jenis Dokumen",
    legalDocVersionLabel: "Versi Dokumen",
    legalDocTitleLabel: "Judul Dokumen",
    legalDocSummaryLabel: "Ringkasan Perubahan",
    legalDocMaterialTitle: "Perubahan Material (Wajib Persetujuan Ulang)",
    legalDocMaterialBody:
      "Seluruh pengguna akan diminta menyetujui ulang dokumen ini saat masuk berikutnya.",
    legalDocPublishButton: "Terbitkan Versi Dokumen",
    legalDocPublishingButton: "Menerbitkan...",
  },
  retentionPage: {
    badgePrefix: "Dokumen Tata Kelola",
    badgeLaw: "UU PDP Pasal 43–44 & PP 80/2019 Pasal 25",
    legalBasisPrefix: "Dasar Hukum:",
    sec1Title: "1. Prinsip Umum Retensi (UU PDP Pasal 43–44 & PP 80/2019 Pasal 25)",
    sec2Title: "2. Jadwal Masa Retensi & Metode Pemusnahan per Kategori",
    colCategory: "Kategori Data & ROPA",
    colSubject: "Subjek Data",
    colPeriod: "Periode Retensi",
    colMethod: "Metode Pemusnahan",
    colOwner: "Penanggung Jawab & Dasar Hukum",
    sec3Title: "3. Pengecualian & Penahanan Hukum (Legal Hold)",
  },
  dsrPage: {
    badge: "UU PDP • Layanan Hak Subjek Data",
    title: "Formulir Pengajuan Hak Subjek Data (DSR)",
    introBeforeSla:
      "Gunakan formulir ini untuk mengajukan permintaan akses, salinan, koreksi, penghapusan, penarikan persetujuan, atau pembatasan pemrosesan data pribadi Anda. Setiap permintaan memiliki target penyelesaian",
    slaHighlight: "SLA 3×24 jam (72 jam)",
    emailRequiredError: "Email pemohon wajib diisi.",
    submitSuccessToast: "Permintaan Hak Subjek Data (DSR) berhasil dikirim.",
    submitErrorToast: "Gagal mengirim permintaan DSR.",
    receiptTitle: "Permintaan DSR Berhasil Dicatat",
    ticketNumberLabel: "Nomor Tiket",
    slaEstimateLabel: "Estimasi SLA (3×24 Jam)",
    maxLabel: "Maks.",
    hoursUnit: "jam",
    receiptNotePrefix: "Simpan nomor tiket Anda. Tim DPO",
    receiptNoteSuffix: "akan menindaklanjuti permintaan Anda sesuai tenggat SLA 3×24 jam.",
    submitAnotherButton: "Ajukan Permintaan Lain",
    fieldEmailLabel: "Email Pemohon",
    fieldEmailPlaceholder: "nama@perusahaan.com",
    fieldTypeLabel: "Jenis Permintaan Hak Subjek Data",
    fieldDescLabel: "Rincian Permintaan",
    fieldDescPlaceholder: "Jelaskan data pribadi yang ingin diakses, disalin, diperbarui, atau dihapus...",
    submittingButton: "Mengirim Permintaan...",
    submitButton: "Kirim Permintaan DSR",
    types: {
      ACCESS: "Akses Data Pribadi (Pasal 5 & 6 UU PDP)",
      COPY: "Salinan / Portabilitas Data (Pasal 13 UU PDP)",
      CORRECTION: "Koreksi / Pembaruan Data (Pasal 7 UU PDP)",
      DELETION: "Penghapusan / Pemusnahan / Delisting (Pasal 8 UU PDP & Pasal 15 PP 71/2019)",
      WITHDRAW_CONSENT: "Penarikan Kembali Persetujuan (Pasal 9 UU PDP)",
      OBJECT_AUTOMATED: "Keberatan atas Pemrosesan Otomatis / AI (Pasal 10 UU PDP)",
      RESTRICT_PROCESSING: "Penundaan / Pembatasan Pemrosesan (Pasal 11 UU PDP)",
    },
  },
};

export type Dictionary = typeof idDictionary;

const enDictionary: Dictionary = {
  common: {
    language: "Language",
    indonesian: "Indonesian",
    english: "English",
    selectLanguageAria: "Select language",
    backToLogin: "Back to Sign In",
    backToDashboard: "Back to Dashboard",
    reload: "Reload",
    save: "Save",
    saving: "Saving...",
    cancel: "Cancel",
    delete: "Delete",
    edit: "Edit",
    view: "View",
    close: "Close",
    add: "Add",
    loading: "Loading...",
    noData: "No data available",
    active: "Active",
    inactive: "Inactive",
    restrictedAccess: "Restricted Access",
    pendingRegistration: "Pending Komdigi Registration",
  },
  nav: {
    menu: "Menu",
    recentlyOpened: "Recently Opened",
    home: "Home",
    dashboard: "Dashboard",
    projects: "Projects",
    tasks: "Tasks",
    finance: "Finance",
    sales: "Sales",
    crm: "Customer Relations",
    procurement: "Procurement",
    inventory: "Inventory",
    assets: "Assets",
    hr: "Human Resources",
    reports: "Reports",
    settings: "Settings",
    administration: "Administration",
    governance: "Governance & Legal",
    dataExplorer: "Data Explorer",
  },
  topbar: {
    selectCompany: "Select Company",
    companyUnavailable: "Company unavailable",
    quickSearchPlaceholder: "Search data, projects, menus...",
    openAttendance: "Open attendance report",
    openNotifications: "Open notifications and team feed",
    changePasswordProfile: "Change Password & Profile",
    logout: "Log Out",
  },
  legalLinks: {
    privacyPolicy: "Privacy Policy",
    terms: "Terms & Conditions",
    cookiePolicy: "Cookie Policy",
    retentionPolicy: "Data Retention Policy",
    dsrForm: "Submit Data Subject Request",
    documentBadgePrefix: "MarkaSuite Legal Document",
    versionLabel: "Version",
    effectiveSinceLabel: "Effective since",
    controllerLabel: "Data Controller",
    operatorLabel: "Operator",
    dpoLabel: "DPO",
    tdpseLabel: "PSE Registration No.",
    legalAddressLabel: "Registered Legal Address",
    downloadCopy: "Download Copy",
    printSavePdf: "Print / Save PDF",
    downloadedAtLabel: "Downloaded at",
  },
  privacyPolicy: {
    title: "Privacy Policy (Indonesian PDP Law Privacy Notice)",
    introBeforeEntity:
      "This document is prepared in accordance with Law No. 27 of 2022 on Personal Data Protection (Indonesian PDP Law, specifically Articles 4, 20, 21, 46, 51, and 56), Government Regulation No. 71 of 2019 (PP PSTE), Government Regulation No. 80 of 2019 (PP PMSE), Kominfo Regulation No. 5 of 2020 on Private Electronic System Operators, and Law No. 11 of 2008 on Electronic Information and Transactions as last amended by Law No. 1 of 2024 (ITE Law). This policy applies to all users of the MarkaSuite platform operated by",
    introDpoPrefix: "with official Data Protection Officer (DPO) contact:",
    s1Title: "1. Lawful Basis for Personal Data Processing (Article 20 PDP Law)",
    s1Body:
      "Personal Data is processed based on valid legal grounds including: (a) performance of the ERP service contract with your tenant organization, (b) compliance with statutory obligations (taxation, accounting, and electronic system audits), (c) proportionate legitimate interests for platform security, and (d) explicit, revocable consent for optional features or communications.",
    s2Title: "2. Data Controller & Data Processor Roles (Article 51 PDP Law)",
    s2BodyPrefix:
      "For platform account credentials, authentication security, consent records, and data subject requests,",
    s2BodyMiddle:
      "acts as the Personal Data Controller. For operational employee, project, customer, and transaction records entered by a Tenant Organization, the Tenant Organization acts as the Personal Data Controller while",
    s2BodySuffix:
      "acts as the Personal Data Processor, processing data strictly under lawful instructions pursuant to the Data Processing Agreement (DPA).",
    s3Title: "3. Purposes of Personal Data Processing",
    s3Body:
      "Account authentication, module and role-based access authorization (RBAC), enterprise operations across projects, sales, finance, procurement, and inventory, security audit logging, abuse prevention, and statutory reporting compliance.",
    s4Title: "4. Categories, Relevance & Details of Collected Personal Data",
    s4Body:
      "We adhere to data minimization and only collect: (a) General Personal Data including account identity submitted by you or provisioned by your Company Administrator (full name, work email, business phone, job title, department), (b) Specific/Sensitive Personal Data under Article 4(2) of the PDP Law where a tenant enables HR/Payroll modules (personal financial/payroll data, bank account, tax ID/NPWP, and leave/medical supporting records protected by strict access controls and encryption), (c) automated session security and technical telemetry (hashed passwords, MFA status, authentication logs, IP address, browser metadata, and strictly necessary session cookies), and (d) business transaction records within enabled modules. This platform is designed for adult corporate/professional users and is not intended for minors (Article 25 PDP Law).",
    s5Title: "5. Processing Duration & Data Retention",
    s5BodyPrefix:
      "Processing continues throughout the active subscription agreement of your organization. Account records are retained while active and up to 2 years after deactivation for audit verification; security audit logs and non-financial transaction records are retained for at least 5 years (Article 25(1)(b) PP 80/2019); invoices, general ledgers, payroll, and tax documents are retained for at least 10 years pursuant to Article 25(1)(a) PP 80/2019 and Indonesian tax legislation (UU KUP). Full schedules are available in the",
    s6Title: "6. Storage Region & Cross-Border Data Transfers (Article 56 PDP Law & Article 21 PP 71/2019)",
    s6BodyPrefix: "Primary platform infrastructure operates in the",
    s6BodyMiddle:
      "region. Where applicable to service delivery, the operator may process or transfer Personal Data via third-party infrastructure providers outside Indonesia, including: (a) managed cloud and database hosting providers (Hostinger, Vercel, Supabase in Asia-Pacific/Global regions), (b) AI/LLM gateways for the Marbot assistant (OpenRouter / Google Gemini / OpenAI in the United States when enabled), and (c) Meta WhatsApp Cloud API when a tenant activates customer messaging integration.",
    s6BodyProtection:
      "Pursuant to Article 56 of the PDP Law and Article 21 of PP 71/2019, cross-border processing and transfers preserve effective regulatory supervision and law enforcement in Indonesia and are safeguarded by: (i) Data Processing Agreements and standard contractual clauses mandating confidentiality, prohibiting AI model training on customer data, and requiring initial incident notification under 72 hours; (ii) encryption in transit (TLS/HTTPS) and at rest (AES-256-GCM); and (iii) data minimization and your explicit consent.",
    s7Title: "7. Data Security & Personal Data Breach Notification (Article 46 PDP Law & Article 24 PP 71/2019)",
    s7BodyPrefix:
      "We implement technical and organizational safeguards including TLS/HTTPS encryption, HttpOnly/Secure/SameSite session cookies, strong password hashing, mandatory Multi-Factor Authentication (MFA) for Administrators, multi-tenant isolation, login rate limiting, and audit trails. In the event of a Personal Data breach or serious system failure,",
    s7BodySuffix:
      "will deliver written notification within 3x24 hours to affected Data Subjects and the competent data protection authority (and report at the earliest opportunity to relevant ministries and law enforcement under Article 24(3) PP 71/2019), detailing the exposed data categories, incident chronology, and remediation measures.",
    s8Title: "8. Data Subject Rights (3x24 Hours SLA), Delisting & Complaints",
    s8BodyPrefix:
      "Under Articles 5 through 15 of the PDP Law, Article 15 of PP 71/2019, and Article 26 of the ITE Law, you have the right to be informed, rectify or update inaccurate data, access and obtain a portable copy of your data, request erasure or termination of processing (including delisting of irrelevant electronic information), withdraw optional consent, object to automated decision-making or AI profiling (Article 10 PDP Law), and restrict processing proportionately. Requests may be submitted via the",
    s8BodyMiddle: "or by emailing our DPO at",
    s8BodySuffix:
      "Verified requests are fulfilled within 3x24 hours. If any objection or dispute arises, you also retain the right to pursue dispute resolution under the laws of the Republic of Indonesia.",
    s9Title: "9. Policy Updates & Mandatory Re-Consent (Article 21(2) PDP Law)",
    s9BodyPrefix:
      "Whenever material changes occur regarding processing purposes, data categories, recipients, or mechanisms in this Privacy Policy,",
    s9BodySuffix:
      "will notify you prior to taking effect and require your explicit re-consent upon your next sign-in.",
  },
  cookiePolicy: {
    title: "Cookie & Browser Storage Notice",
    introBeforeEntity: "This notice is issued by",
    introAfterEntity:
      "in compliance with Law No. 27 of 2022 (Indonesian PDP Law, Articles 20 & 21), Government Regulation No. 71 of 2019 (PP PSTE), Kominfo Regulation No. 5 of 2020, and Law No. 11 of 2008 as last amended by Law No. 1 of 2024 (ITE Law) to transparently explain how cookies and browser storage are used on the MarkaSuite platform.",
    s1Title: "1. Strictly Necessary Session Cookies",
    s1Body:
      "MarkaSuite uses only strictly necessary cookies essential for authentication, role authorization, and session security (legal basis: contract performance and electronic system security):",
    tableName: "Name",
    tablePurpose: "Purpose",
    tableSecurity: "Security Attributes",
    tableDuration: "Retention",
    accessTokenPurpose: "Validates active authenticated session with the API server",
    accessTokenDuration: "24 hours",
    refreshTokenPurpose: "Renews encrypted sessions without repeated sign-ins",
    refreshTokenDuration: "7 days / until Log Out",
    erpSessionPurpose: "Non-sensitive session indicator for login/dashboard routing",
    erpSessionDuration: "Session-bound / until Log Out",
    localeCookiePurpose: "Stores your preferred interface language (Indonesian or English)",
    localeCookieDuration: "1 year",
    s2Title: "2. Local Browser Preference Storage",
    s2Body:
      "Non-sensitive interface preferences (such as sidebar state, active company context, language selection, and workspace filters) are stored in your device's local browser storage for smooth navigation and automatically cleared upon Log Out. We never store passwords or raw secrets accessible to scripts outside secure session handling.",
    s3Title: "3. No Third-Party Advertising or Cross-Site Tracking Cookies",
    s3Body:
      "MarkaSuite does not deploy marketing cookies, targeted advertising cookies, or third-party cross-site behavioral trackers. Should any non-essential cookies (such as optional analytics) be introduced in the future, the platform will request your explicit opt-in consent beforehand under the PDP Law.",
    s4Title: "4. Managing & Disabling Cookies",
    s4Body:
      "You may clear or block cookies at any time through your browser privacy settings (Chrome, Edge, Safari, Firefox) or by clicking Log Out to terminate all active sessions. Please note that disabling strictly necessary session cookies will prevent login and ERP dashboard access from functioning properly.",
    s5Title: "5. Policy Changes & Contact",
    s5BodyPrefix:
      "Any material updates to this Cookie Policy will be published as a new document version on the platform. Questions or complaints regarding cookie usage and privacy may be directed to",
    s5BodyMiddle: "via email at",
    s5BodySuffix: "or through the",
  },
  terms: {
    title: "Terms & Conditions of Service",
    s1Title: "1. Scope of Service",
    s1BodyPrefix:
      "MarkaSuite is a cloud-based Enterprise Resource Planning (ERP) software platform provided by",
    s1BodySuffix:
      "for managing projects, customer relationships, finance, inventory, and enterprise reporting.",
    s2Title: "2. Eligibility & Account Security",
    s2Body:
      "User accounts are provisioned exclusively through official invitations by a Company Administrator or Super Administrator. Users must safeguard credentials, refrain from sharing accounts, and enable Multi-Factor Authentication (MFA) whenever required.",
    s3Title: "3. Acceptable Use & Prohibited Content Governance (ITE Law & Kominfo Reg. 5/2020)",
    s3Body:
      "Users are prohibited from unauthorized access, API abuse, automated scraping, uploading unlawful content (Indonesian Law No. 11 of 2008 as amended by Law No. 1 of 2024 on ITE and Article 9 of Kominfo Reg. 5/2020), or any action that compromises data integrity or system availability. Pursuant to Articles 14–15 of Kominfo Reg. 5/2020, the Operator maintains a reporting channel and acts upon lawful takedown orders within 24 hours (or 4 hours for urgent prohibited content) and cooperates with lawful regulatory supervision and law enforcement access (Articles 21–36 of Kominfo Reg. 5/2020).",
    s4Title: "4. Intellectual Property & Software Copyright (Law No. 28 of 2014)",
    s4Body:
      "The MarkaSuite computer program, source code, database architecture, user interface, trademarks, logos, and documentation are protected under Indonesian Copyright Law No. 28 of 2014 (Article 40(1)(s) and Article 59) and remain the exclusive property of the Operator. Tenant Organizations receive a limited, non-exclusive, non-transferable license solely for internal business operations during an active subscription. Copying, modification, reverse engineering, decompilation, or unauthorized redistribution is strictly prohibited (Articles 9 & 113 Copyright Law). All business data and records uploaded by a Tenant Organization remain the sole property of that Tenant Organization. Copyright infringement notices may be submitted to the official contact below under Articles 54–56 of the Copyright Law.",
    s5Title: "5. Electronic Contracts, Transactions & Consumer Complaints (PP No. 80/2019 & PP No. 71/2019)",
    s5Body:
      "Electronic acceptance of these Terms and subscription agreements constitutes a valid and binding Electronic Contract (Articles 46–48 PP 71/2019 & Articles 52–53 PP 80/2019). Module specifications, subscription terms, payment, cancellation, and termination rules are disclosed transparently prior to agreement. Pursuant to Article 25 of PP 80/2019, electronic financial transaction records are retained for at least 10 years and non-financial transaction records for at least 5 years. User and consumer complaints are handled via the Operator's official contact channel.",
    s6Title: "6. Service Suspension & Termination",
    s6Body:
      "Administrators or the Operator reserve the right to suspend or deactivate account access in the event of security violations, copyright infringement, prohibited content uploads, suspicious repeated access attempts, or termination of the user's assignment within the company.",
    s7Title: "7. Governing Law & Private PSE Identity",
    s7BodyPrefix:
      "These Terms and Conditions are governed by the laws of the Republic of Indonesia (including the Civil Code, Law No. 11 of 2008 as amended by Law No. 1 of 2024 on ITE, PDP Law No. 27 of 2022, Copyright Law No. 28 of 2014, PP No. 71 of 2019, PP No. 80 of 2019, and Kominfo Reg. No. 5 of 2020). Service, copyright, or prohibited content complaints may be directed to",
  },
  governance: {
    pageTitle: "Governance & Legal Control Center",
    pageSubtitle:
      "PDP Law Compliance, Publication Readiness (PSE & Legal Gate), 3x24h DSR Queue, ROPA, and Consent Ledger.",
    loadingMessage: "Loading Governance & Legal Control Center...",
    restrictedMessage:
      "The Governance & Legal Control Center is restricted exclusively to Super Administrators. Company Administrators are not authorized to view or modify platform legal data.",
    cardWebsiteStatus: "Website Status",
    cardReadyToPublish: "Ready to publish",
    cardActiveBlockersSuffix: "active blockers",
    cardDsrQueue: "DSR Queue (3x24 Hours)",
    cardTicketsSuffix: "Tickets",
    cardSlaBreachedSuffix: "tickets breached SLA",
    cardSlaSafe: "All SLAs on track",
    cardRopa: "Recorded ROPA",
    cardActivitiesSuffix: "Activities",
    cardRopaSubtitle: "Record of Processing Activities",
    cardConsentLedger: "Consent Ledger",
    cardEntriesSuffix: "Records",
    cardConsentSubtitle: "Latest 100 consent entries",
    tabReadiness: "Launch Readiness & Website State",
    tabLegalDocs: "Legal Documents",
    tabDsr: "DSR Queue",
    tabRopa: "ROPA",
    tabRetention: "Retention Policy",
    tabSso: "Enterprise SSO (SAML/OIDC)",
    tabConsents: "Consent Ledger",
    checklistTitle: "Launch Gate Checklist",
    badgeReady: "Ready to Publish",
    badgeNotReady: "Not Ready to Publish",
    blockerBannerTitle: "Active Publication Blockers",
    blockerBannerBody:
      "Website status cannot be changed to published until all mandatory blockers below are satisfied.",
    mandatoryBlockerBadge: "MANDATORY BLOCKER",
    formTitle: "Website State & PSE Settings",
    formSubtitle:
      "Update legal entity identity, official address, DPO contact, PSE registration number, and publication status.",
    fieldWebsiteStatus: "Website Status",
    fieldLegalEntity: "Legal Entity Name",
    fieldLegalAddress: "Registered Legal Address",
    fieldContactEmail: "Official Contact / DPO Email",
    fieldPicName: "PIC / DPO Name",
    fieldTdpse: "PSE Registration Number (Komdigi)",
    fieldDomain: "Canonical Domain (OSS)",
    fieldServerRegion: "Server / Hosting Region",
    saveStateButton: "Save Website State",
    legalDocsPublishTitle: "Publish Legal Document Version",
    legalDocsPublishSubtitle:
      "Publish a new version of Privacy Policy, Terms & Conditions, or Cookie Policy. Check material change to require user re-consent.",
    legalDocsHistoryTitle: "Legal Document History & Active Versions",
    legalDocsHistorySubtitle:
      "All legal document versions stored in the system along with their SHA-256 hashes.",
    legalDocTypeLabel: "Document Type",
    legalDocVersionLabel: "Document Version",
    legalDocTitleLabel: "Document Title",
    legalDocSummaryLabel: "Summary of Changes",
    legalDocMaterialTitle: "Material Change (Require Re-Consent)",
    legalDocMaterialBody:
      "All users will be prompted to re-consent to this document upon their next sign-in.",
    legalDocPublishButton: "Publish Document Version",
    legalDocPublishingButton: "Publishing...",
  },
  retentionPage: {
    badgePrefix: "Governance Document",
    badgeLaw: "PDP Law Art. 43–44 & GR 80/2019 Art. 25",
    legalBasisPrefix: "Legal Basis:",
    sec1Title: "1. General Retention Principles (PDP Law Art. 43–44 & GR 80/2019 Art. 25)",
    sec2Title: "2. Retention Schedule & Disposal Methods by Category",
    colCategory: "Data Category & ROPA",
    colSubject: "Data Subjects",
    colPeriod: "Retention Period",
    colMethod: "Disposal Method",
    colOwner: "Data Owner & Legal Basis",
    sec3Title: "3. Exceptions & Legal Hold",
  },
  dsrPage: {
    badge: "PDP Law • Data Subject Rights Portal",
    title: "Data Subject Rights (DSR) Request Form",
    introBeforeSla:
      "Use this form to submit a request to access, obtain a copy, rectify, erase, withdraw consent, or restrict processing of your personal data. Every verified request has a target resolution of",
    slaHighlight: "3×24 hours (72 hours) SLA",
    emailRequiredError: "Requester email is required.",
    submitSuccessToast: "Data Subject Rights (DSR) request submitted successfully.",
    submitErrorToast: "Failed to submit DSR request.",
    receiptTitle: "DSR Request Recorded Successfully",
    ticketNumberLabel: "Ticket Number",
    slaEstimateLabel: "SLA Deadline (3×24 Hours)",
    maxLabel: "Due by",
    hoursUnit: "hours",
    receiptNotePrefix: "Please save your ticket number. Our DPO team",
    receiptNoteSuffix: "will follow up on your request within the 3×24 hours SLA.",
    submitAnotherButton: "Submit Another Request",
    fieldEmailLabel: "Requester Email",
    fieldEmailPlaceholder: "name@company.com",
    fieldTypeLabel: "Data Subject Request Type",
    fieldDescLabel: "Request Details",
    fieldDescPlaceholder: "Describe the personal data you wish to access, copy, rectify, or erase...",
    submittingButton: "Submitting Request...",
    submitButton: "Submit DSR Request",
    types: {
      ACCESS: "Access Personal Data (Articles 5 & 6 PDP Law)",
      COPY: "Data Copy / Portability (Article 13 PDP Law)",
      CORRECTION: "Rectification / Update (Article 7 PDP Law)",
      DELETION: "Erasure / Disposal / Delisting (Article 8 PDP Law & Article 15 GR 71/2019)",
      WITHDRAW_CONSENT: "Withdraw Consent (Article 9 PDP Law)",
      OBJECT_AUTOMATED: "Object to Automated / AI Processing (Article 10 PDP Law)",
      RESTRICT_PROCESSING: "Delay / Restrict Processing (Article 11 PDP Law)",
    },
  },
};

export const DICTIONARIES: Record<Locale, Dictionary> = {
  id: idDictionary,
  en: enDictionary,
};

export function getDictionary(locale: Locale): Dictionary {
  return DICTIONARIES[locale] ?? DICTIONARIES.id;
}

/**
 * Peta terjemahan bersih untuk komponen navigasi/label dinamis yang masih
 * memanggil `t(label)`. Setiap pasangan dipastikan murni Bahasa Indonesia <-> Bahasa Inggris.
 */
const CLEAN_PHRASE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["Menu", "Menu"],
  ["Beranda", "Home"],
  ["Dasbor", "Dashboard"],
  ["Proyek", "Projects"],
  ["Tugas", "Tasks"],
  ["Keuangan", "Finance"],
  ["Penjualan", "Sales"],
  ["Hubungan Pelanggan", "CRM"],
  ["Pengadaan", "Procurement"],
  ["Persediaan", "Inventory"],
  ["Aset", "Assets"],
  ["Sumber Daya Manusia", "Human Resources"],
  ["Sumber Daya", "Resources"],
  ["Laporan", "Reports"],
  ["Pengaturan", "Settings"],
  ["Administrasi", "Administration"],
  ["Tata Kelola & Legal", "Governance & Legal"],
  ["Penjelajah Data", "Data Explorer"],
  ["Baru Dibuka", "Recently Opened"],
  ["Linimasa Proyek", "Project Timeline"],
  ["Paket Kerja", "Work Package"],
  ["Ringkasan Perusahaan", "Company Overview"],
  ["Ringkasan Keuangan", "Financial Summary"],
  ["Ringkasan Eksekutif", "Executive Summary"],
  ["Daftar Proyek", "Project List"],
  ["Notifikasi", "Notifications"],
  ["Aktivitas", "Activities"],
  ["Kontak", "Contacts"],
  ["Peringatan", "Alerts"],
  ["Keluar", "Log Out"],
  ["Simpan", "Save"],
  ["Simpan Draf", "Save Draft"],
  ["Batal", "Cancel"],
  ["Hapus", "Delete"],
  ["Ubah", "Edit"],
  ["Lihat", "View"],
  ["Tutup", "Close"],
  ["Tambah", "Add"],
  ["Kembali", "Back"],
  ["Menunggu Persetujuan", "Pending Approval"],
  ["Disetujui", "Approved"],
  ["Ditolak", "Rejected"],
  ["Selesai", "Completed"],
  ["Berjalan", "In Progress"],
  ["Terlambat", "Delayed"],
  ["Perusahaan", "Company"],
  ["Perusahaan tidak tersedia", "Company unavailable"],
  ["Pilih Perusahaan", "Select Company"],
  ["Ubah Kata Sandi & Profil", "Change Password & Edit Profile"],
  ["Laporan Kehadiran", "Attendance Report"],
  ["Kepatuhan & Tata Kelola", "Compliance & Governance"],
  ["Manajemen Pengguna", "User Management"],
  ["Manajemen Peran", "Role Management"],
  ["Integrasi", "Integrations"],
  ["Permintaan", "Requests"],
  ["Rencana Mingguan", "Weekly Plan"],
  ["Tugas Harian", "Daily Tasks"],
];

const ID_LOOKUP = new Map<string, string>();
const EN_LOOKUP = new Map<string, string>();

for (const [idText, enText] of CLEAN_PHRASE_PAIRS) {
  EN_LOOKUP.set(idText.toLowerCase(), enText);
  EN_LOOKUP.set(enText.toLowerCase(), enText);
  ID_LOOKUP.set(enText.toLowerCase(), idText);
  ID_LOOKUP.set(idText.toLowerCase(), idText);
}

// Normalisasi alias lama yang sebelumnya campur bahasa agar otomatis bersih
ID_LOOKUP.set("dashboard", "Dasbor");
ID_LOOKUP.set("finance", "Keuangan");
ID_LOOKUP.set("projects", "Proyek");
ID_LOOKUP.set("tasks", "Tugas");
ID_LOOKUP.set("procurement", "Pengadaan");
ID_LOOKUP.set("inventory", "Persediaan");
ID_LOOKUP.set("assets", "Aset");
ID_LOOKUP.set("administration", "Administrasi");
ID_LOOKUP.set("settings", "Pengaturan");
ID_LOOKUP.set("reports", "Laporan");
ID_LOOKUP.set("recently opened", "Baru Dibuka");
ID_LOOKUP.set("log out", "Keluar");
ID_LOOKUP.set("log out sesi", "Keluar");
ID_LOOKUP.set("simpan draft", "Simpan Draf");
ID_LOOKUP.set("pending approval", "Menunggu Persetujuan");
ID_LOOKUP.set("pilih context company", "Pilih Perusahaan");
ID_LOOKUP.set("company tidak tersedia", "Perusahaan tidak tersedia");

export function translatePhrase(text: string, locale: Locale): string {
  const trimmed = text.trim();
  if (!trimmed) return text;
  const key = trimmed.toLowerCase();
  const translated = locale === "en" ? EN_LOOKUP.get(key) : ID_LOOKUP.get(key);
  return translated ?? text;
}
