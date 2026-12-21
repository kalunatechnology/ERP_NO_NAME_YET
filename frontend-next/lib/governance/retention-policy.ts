export interface RetentionScheduleItem {
  id: string;
  ropaRef: string;
  category: string;
  subjectCategories: string;
  retentionPeriod: string;
  deletionMethod: string;
  ownerRole: string;
  legalBasis: string;
}

export const RETENTION_POLICY_META = {
  documentId: "POL-GOV-RET-01",
  title: "Kebijakan Masa Retensi & Pemusnahan Data Pribadi",
  legalReferences:
    "UU No. 27 Tahun 2022 (UU PDP) Pasal 16 ayat (2) huruf e & Pasal 43–44, PP No. 71 Tahun 2019 (PP PSTE), PP No. 80 Tahun 2019 (PMSE) Pasal 25, Permenkominfo No. 5 Tahun 2020, serta UU KUP",
  principles: [
    "Data Pribadi hanya disimpan selama masih relevan dengan tujuan pemrosesan yang sah atau selama diwajibkan oleh peraturan perundang-undangan.",
    "Apabila jangka waktu retensi berakhir, tujuan pemrosesan telah tercapai, atau terdapat permintaan penghapusan yang sah (DSR) tanpa kewajiban penahanan hukum, Pengendali wajib melakukan penghapusan atau pemusnahan secara aman sehingga data tidak dapat direkonstruksi kembali.",
    "Bukti pelaksanaan pemusnahan atau anonimisasi dicatat dalam log audit tata kelola.",
  ],
  legalHoldNote:
    "Apabila data pribadi sedang menjadi objek sengketa hukum, pemeriksaan pajak, atau investigasi insiden keamanan aktif, pemusnahan ditunda (legal hold) hingga proses hukum selesai dan dicatat oleh DPO.",
};

export const RETENTION_SCHEDULE: RetentionScheduleItem[] = [
  {
    id: "RET-01",
    ropaRef: "ROPA-01",
    category: "Akun & Autentikasi IAM",
    subjectCategories: "Karyawan, Admin Perusahaan, Pengguna Terundang",
    retentionPeriod: "Selama akun aktif + 2 tahun setelah penonaktifan (log audit keamanan: 5 tahun)",
    deletionMethod: "Penghapusan kredensial/secret MFA dan anonimisasi profil pada iam_user",
    ownerRole: "Super Admin & DPO",
    legalBasis: "UU PDP Pasal 20 & 43–44; PP 71/2019 (PSTE); Pelaksanaan Perjanjian & Keamanan Sistem",
  },
  {
    id: "RET-02",
    ropaRef: "ROPA-02",
    category: "Proyek, CRM & Penagihan Keuangan",
    subjectCategories: "PIC Klien B2B, Karyawan Pelaksana",
    retentionPeriod: "10 tahun untuk faktur, pajak, dan buku besar; minimal 5 tahun untuk catatan transaksi non-keuangan",
    deletionMethod: "Arsip terkunci selama masa wajib, lalu hard-delete & penimpaan backup kedaluwarsa",
    ownerRole: "Company Admin & Finance Lead",
    legalBasis: "PP 80/2019 Pasal 25 (10 thn keuangan / 5 thn non-keuangan); UU KUP; UU PDP Pasal 43–44",
  },
  {
    id: "RET-03",
    ropaRef: "ROPA-03",
    category: "Asisten AI / Marbot & Knowledge Engine",
    subjectCategories: "Pengguna Internal (Staff, SPV, PM, Admin)",
    retentionPeriod: "1 tahun untuk riwayat percakapan/prompt AI; 5 tahun untuk log audit akses",
    deletionMethod: "Purge terjadwal pada tabel percakapan AI & anonimisasi user_id pada log",
    ownerRole: "Engineering Lead & DPO",
    legalBasis: "UU PDP Pasal 16(2)(e) & 43–44; PP 71/2019; Kepentingan yang Sah & Audit Keamanan",
  },
  {
    id: "RET-04",
    ropaRef: "ROPA-04",
    category: "Integrasi WhatsApp CRM",
    subjectCategories: "Prospek/Leads, PIC Pelanggan Eksternal",
    retentionPeriod: "Selama relasi aktif + minimal 5 tahun untuk bukti transaksi non-keuangan (atau lebih cepat via DSR bila tidak terkait transaksi)",
    deletionMethod: "Penghapusan riwayat pesan inbound/outbound & anonimisasi nomor kontak",
    ownerRole: "CRM Lead & Company Admin",
    legalBasis: "PP 80/2019 Pasal 25; UU PDP Pasal 20 & 43–44",
  },
  {
    id: "RET-05",
    ropaRef: "ROPA-05",
    category: "Procurement & Data Vendor",
    subjectCategories: "PIC Vendor/Supplier, Pemilik Usaha Perorangan",
    retentionPeriod: "10 tahun untuk PO, faktur vendor, dan bukti pembayaran",
    deletionMethod: "Pengarsipan terkunci lalu penghapusan permanen dari database & arsip",
    ownerRole: "Procurement & Finance Lead",
    legalBasis: "PP 80/2019 Pasal 25 (10 tahun); UU KUP; UU PDP Pasal 43–44",
  },
  {
    id: "RET-06",
    ropaRef: "ROPA-06",
    category: "Inventory & Aset Custodian",
    subjectCategories: "Karyawan Pemegang Aset, Petugas Gudang",
    retentionPeriod: "Selama aset aktif + 5 tahun setelah disposal aset",
    deletionMethod: "Anonimisasi identitas custodian pada histori aset tanpa merusak saldo ledger",
    ownerRole: "Warehouse / Asset Lead & Company Admin",
    legalBasis: "UU PDP Pasal 43–44; PP 71/2019; Tata Kelola Aset & Audit Internal",
  },
  {
    id: "RET-07",
    ropaRef: "ROPA-07",
    category: "Consent Ledger & Tiket DSR",
    subjectCategories: "Seluruh Pengguna & Pemohon DSR Publik",
    retentionPeriod: "5 tahun sejak pencabutan persetujuan atau penutupan tiket DSR",
    deletionMethod: "Penghapusan aman / anonimisasi permanen setelah masa pembuktian hukum selesai",
    ownerRole: "Data Protection Officer (DPO)",
    legalBasis: "UU PDP Pasal 20, 30–35 & 43–44; PP 71/2019; PP 80/2019 Pasal 25",
  },
  {
    id: "RET-08",
    ropaRef: "ROPA-08",
    category: "SDM (HR), Penggajian (Payroll), Absensi & Cuti (Data Pribadi Spesifik)",
    subjectCategories: "Karyawan Aktif & Mantan Karyawan Perusahaan Tenant",
    retentionPeriod: "10 tahun untuk slip gaji, bukti potong PPh 21, dan jurnal payroll; 5 tahun untuk catatan absensi, lembur, dan bukti cuti/sakit",
    deletionMethod: "Enkripsi arsip selama masa wajib pajak/ketenagakerjaan, lalu pemusnahan aman & anonimisasi lampiran bukti",
    ownerRole: "HR Lead, Finance Lead & DPO",
    legalBasis: "UU PDP Pasal 4 ayat (2) (Data Pribadi Spesifik), Pasal 20 & 43–44; UU KUP (10 tahun); PP 80/2019 Pasal 25",
  },
];

export const RETENTION_POLICY_META_EN = {
  documentId: "POL-GOV-RET-01",
  title: "Personal Data Retention & Disposal Policy",
  legalReferences:
    "Law No. 27 of 2022 (Indonesian PDP Law) Articles 16(2)(e) & 43–44, GR No. 71 of 2019 (PP PSTE), GR No. 80 of 2019 (PP PMSE) Article 25, Kominfo Reg. No. 5 of 2020, and Tax Administration Law (UU KUP)",
  principles: [
    "Personal Data is retained only for as long as it remains relevant to its lawful processing purpose or as required by prevailing laws and regulations.",
    "Once the retention period expires, the processing purpose is fulfilled, or a valid Data Subject erasure request (DSR) is received without an overriding statutory hold, the Controller must securely delete or anonymize the data so it cannot be reconstructed.",
    "Evidence of disposal or anonymization is recorded in the governance audit trail.",
  ],
  legalHoldNote:
    "Where Personal Data is subject to an active legal dispute, tax audit, or security incident investigation, disposal is suspended (legal hold) until the legal process concludes and is logged by the DPO.",
};

export const RETENTION_SCHEDULE_EN: RetentionScheduleItem[] = [
  {
    id: "RET-01",
    ropaRef: "ROPA-01",
    category: "IAM Accounts & Authentication",
    subjectCategories: "Employees, Company Admins, Invited Users",
    retentionPeriod: "While account is active + 2 years after deactivation (security audit logs: 5 years)",
    deletionMethod: "Deletion of credentials/MFA secrets and profile anonymization on iam_user",
    ownerRole: "Super Admin & DPO",
    legalBasis: "PDP Law Art. 20 & 43–44; GR 71/2019 (PSTE); Contract Performance & System Security",
  },
  {
    id: "RET-02",
    ropaRef: "ROPA-02",
    category: "Projects, CRM & Financial Billing",
    subjectCategories: "B2B Client PICs, Operational Staff",
    retentionPeriod: "10 years for invoices, tax records, and general ledgers; at least 5 years for non-financial transaction records",
    deletionMethod: "Locked archive during statutory period, followed by hard-delete & backup expiration overwrite",
    ownerRole: "Company Admin & Finance Lead",
    legalBasis: "GR 80/2019 Art. 25 (10 yrs financial / 5 yrs non-financial); UU KUP; PDP Law Art. 43–44",
  },
  {
    id: "RET-03",
    ropaRef: "ROPA-03",
    category: "AI Assistant / Marbot & Knowledge Engine",
    subjectCategories: "Internal Users (Staff, SPV, PM, Admin)",
    retentionPeriod: "1 year for AI conversation/prompt history; 5 years for access audit logs",
    deletionMethod: "Scheduled purge on AI conversation tables & user_id anonymization in logs",
    ownerRole: "Engineering Lead & DPO",
    legalBasis: "PDP Law Art. 16(2)(e) & 43–44; GR 71/2019; Legitimate Interest & Security Audit",
  },
  {
    id: "RET-04",
    ropaRef: "ROPA-04",
    category: "WhatsApp CRM Integration",
    subjectCategories: "Leads/Prospects, External Customer PICs",
    retentionPeriod: "During active relationship + at least 5 years for non-financial transaction records (or earlier via DSR if unrelated to transactions)",
    deletionMethod: "Deletion of inbound/outbound message history & anonymization of contact numbers",
    ownerRole: "CRM Lead & Company Admin",
    legalBasis: "GR 80/2019 Art. 25; PDP Law Art. 20 & 43–44",
  },
  {
    id: "RET-05",
    ropaRef: "ROPA-05",
    category: "Procurement & Vendor Records",
    subjectCategories: "Vendor/Supplier PICs, Sole Proprietors",
    retentionPeriod: "10 years for Purchase Orders, vendor invoices, and payment proofs",
    deletionMethod: "Locked archival followed by permanent deletion from database & backups",
    ownerRole: "Procurement & Finance Lead",
    legalBasis: "GR 80/2019 Art. 25 (10 years); UU KUP; PDP Law Art. 43–44",
  },
  {
    id: "RET-06",
    ropaRef: "ROPA-06",
    category: "Inventory & Asset Custodianship",
    subjectCategories: "Asset Custodian Employees, Warehouse Staff",
    retentionPeriod: "While asset is active + 5 years after asset disposal",
    deletionMethod: "Anonymization of custodian identity in asset history without breaking ledger balances",
    ownerRole: "Warehouse / Asset Lead & Company Admin",
    legalBasis: "PDP Law Art. 43–44; GR 71/2019; Asset Governance & Internal Audit",
  },
  {
    id: "RET-07",
    ropaRef: "ROPA-07",
    category: "Consent Ledger & DSR Tickets",
    subjectCategories: "All Users & Public DSR Requesters",
    retentionPeriod: "5 years from consent withdrawal or DSR ticket closure",
    deletionMethod: "Secure deletion / permanent anonymization after statutory evidentiary period",
    ownerRole: "Data Protection Officer (DPO)",
    legalBasis: "PDP Law Art. 20, 30–35 & 43–44; GR 71/2019; GR 80/2019 Art. 25",
  },
  {
    id: "RET-08",
    ropaRef: "ROPA-08",
    category: "HR, Payroll, Attendance & Leave (Specific Personal Data)",
    subjectCategories: "Active & Former Employees of Tenant Organizations",
    retentionPeriod: "10 years for payslips, tax withholding (PPh 21), and payroll journals; 5 years for attendance, overtime, and leave/medical records",
    deletionMethod: "Encrypted archive during statutory tax/labor period, followed by secure disposal & anonymization of attachments",
    ownerRole: "HR Lead, Finance Lead & DPO",
    legalBasis: "PDP Law Art. 4(2) (Specific Personal Data), Art. 20 & 43–44; UU KUP (10 yrs); GR 80/2019 Art. 25",
  },
];

export function getRetentionPolicyData(locale: string) {
  if (locale === "en") {
    return {
      meta: RETENTION_POLICY_META_EN,
      schedule: RETENTION_SCHEDULE_EN,
    };
  }
  return {
    meta: RETENTION_POLICY_META,
    schedule: RETENTION_SCHEDULE,
  };
}
