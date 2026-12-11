import crypto from 'crypto';
import prisma from '../../config/database';
import { ValidationError } from '../../utils/errors';

/**
 * Kebijakan cuti per perusahaan. Semua angka disimpan di database dan dapat diubah HR Tier 1:
 *  - kuota cuti tahunan,
 *  - batas maksimal hari kerja berturut-turut (default & override per jenis),
 *  - daftar jenis cuti beserta pilihan "memotong kuota" atau tidak.
 * Hari dihitung sebagai hari kerja Senin–Jumat (zona waktu Asia/Jakarta).
 */

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DEFAULT_QUOTA = 12;
const DEFAULT_MAX_CONSECUTIVE = 5;
const DEFAULT_TYPES = [
  { code: 'CUTI_TAHUNAN', name: 'Cuti Tahunan', deducts_quota: true, sort_order: 1 },
  { code: 'SAKIT', name: 'Sakit', deducts_quota: false, sort_order: 2 },
  { code: 'IZIN', name: 'Izin', deducts_quota: false, sort_order: 3 },
];
const PENDING_STATUSES = ['PENDING_HR', 'REGISTERED', 'IN_PROGRESS'];
const APPROVED_STATUSES = ['APPROVED', 'COMPLETED', 'CANCELLATION_PENDING'];

let leaveTablesReady = false;

export interface LeaveTypeRow {
  code: string;
  name: string;
  deducts_quota: boolean;
  is_active: boolean;
  max_consecutive_days: number | null;
  sort_order: number;
}

export interface LeaveSettings {
  annual_quota_days: number;
  max_consecutive_days: number;
  types: LeaveTypeRow[];
}

export interface LeaveBalance {
  year: number;
  quota: number;
  used: number;
  pending: number;
  remaining: number;
}

export async function ensureLeaveTables(): Promise<void> {
  if (leaveTablesReady) return;
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "hr_leave_setting" (
      "company_id" TEXT PRIMARY KEY,
      "tenant_id" TEXT,
      "annual_quota_days" INTEGER NOT NULL DEFAULT ${DEFAULT_QUOTA},
      "max_consecutive_days" INTEGER NOT NULL DEFAULT ${DEFAULT_MAX_CONSECUTIVE},
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`);
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "hr_leave_type" (
      "id" TEXT PRIMARY KEY,
      "company_id" TEXT NOT NULL,
      "code" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "deducts_quota" BOOLEAN NOT NULL DEFAULT false,
      "is_active" BOOLEAN NOT NULL DEFAULT true,
      "max_consecutive_days" INTEGER,
      "sort_order" INTEGER NOT NULL DEFAULT 0,
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE ("company_id", "code")
    );`);
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "hr_leave_quota_override" (
      "company_id" TEXT NOT NULL,
      "user_id" TEXT NOT NULL,
      "year" INTEGER NOT NULL,
      "quota_days" INTEGER NOT NULL,
      "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY ("company_id", "user_id", "year")
    );`);
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "hr_leave_detail" (
      "request_id" TEXT PRIMARY KEY,
      "company_id" TEXT NOT NULL,
      "user_id" TEXT NOT NULL,
      "leave_type_code" TEXT NOT NULL,
      "leave_type_name" TEXT NOT NULL,
      "deducts_quota" BOOLEAN NOT NULL DEFAULT false,
      "start_date" DATE NOT NULL,
      "end_date" DATE NOT NULL,
      "working_days" INTEGER NOT NULL,
      "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    );`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "hr_leave_detail_company_user_idx" ON "hr_leave_detail" ("company_id", "user_id");`);
  leaveTablesReady = true;
}

// ---------------------------------------------------------------------------
// Perhitungan tanggal (hari kerja Senin–Jumat, WIB)
// ---------------------------------------------------------------------------

/** Tanggal kalender WIB (YYYY-MM-DD) dari instan waktu. */
export function toWibDateString(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new ValidationError('Tanggal cuti tidak valid.');
  return new Date(date.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

function parseDay(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

/** Jumlah hari kerja (Senin–Jumat) antara dua tanggal, inklusif, dibatasi opsional pada satu tahun. */
export function countWorkingDays(start: string, end: string, onlyYear?: number): number {
  let count = 0;
  const cursor = parseDay(start);
  const last = parseDay(end);
  while (cursor <= last) {
    const dow = cursor.getUTCDay();
    if (dow !== 0 && dow !== 6 && (onlyYear === undefined || cursor.getUTCFullYear() === onlyYear)) count += 1;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return count;
}

export function currentWibYear(): number {
  return Number(toWibDateString(new Date()).slice(0, 4));
}

// ---------------------------------------------------------------------------
// Pengaturan
// ---------------------------------------------------------------------------

export async function getLeaveSettings(companyId: string, tenantId: string | null = null): Promise<LeaveSettings> {
  await ensureLeaveTables();
  await prisma.$executeRaw`
    INSERT INTO "hr_leave_setting" ("company_id", "tenant_id") VALUES (${companyId}, ${tenantId})
    ON CONFLICT ("company_id") DO NOTHING`;
  const existing = await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT COUNT(*)::bigint AS n FROM "hr_leave_type" WHERE "company_id" = ${companyId}`;
  if (Number(existing[0]?.n ?? 0) === 0) {
    for (const type of DEFAULT_TYPES) {
      await prisma.$executeRaw`
        INSERT INTO "hr_leave_type" ("id", "company_id", "code", "name", "deducts_quota", "sort_order")
        VALUES (${crypto.randomUUID()}, ${companyId}, ${type.code}, ${type.name}, ${type.deducts_quota}, ${type.sort_order})
        ON CONFLICT ("company_id", "code") DO NOTHING`;
    }
  }
  const [setting] = await prisma.$queryRaw<Array<{ annual_quota_days: number; max_consecutive_days: number }>>`
    SELECT "annual_quota_days", "max_consecutive_days" FROM "hr_leave_setting" WHERE "company_id" = ${companyId}`;
  const types = await prisma.$queryRaw<LeaveTypeRow[]>`
    SELECT "code", "name", "deducts_quota", "is_active", "max_consecutive_days", "sort_order"
    FROM "hr_leave_type" WHERE "company_id" = ${companyId} ORDER BY "sort_order" ASC, "name" ASC`;
  return {
    annual_quota_days: Number(setting?.annual_quota_days ?? DEFAULT_QUOTA),
    max_consecutive_days: Number(setting?.max_consecutive_days ?? DEFAULT_MAX_CONSECUTIVE),
    types: types.map((type) => ({ ...type, max_consecutive_days: type.max_consecutive_days === null ? null : Number(type.max_consecutive_days), sort_order: Number(type.sort_order) })),
  };
}

function positiveInt(value: unknown, label: string, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new ValidationError(`${label} harus bilangan bulat ${min}–${max}.`);
  return n;
}

export async function updateLeaveSettings(companyId: string, tenantId: string | null, input: any): Promise<LeaveSettings> {
  await getLeaveSettings(companyId, tenantId);
  const quota = positiveInt(input?.annual_quota_days, 'Kuota cuti tahunan', 0, 365);
  const maxDays = positiveInt(input?.max_consecutive_days, 'Maksimal cuti berturut-turut', 1, 365);
  const rawTypes: any[] = Array.isArray(input?.types) ? input.types : [];
  const seen = new Set<string>();
  const types = rawTypes.map((raw, index) => {
    const code = String(raw?.code ?? '').trim().toUpperCase().replace(/[^A-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
    const name = String(raw?.name ?? '').trim();
    if (!code || code.length > 30) throw new ValidationError('Kode jenis cuti wajib diisi (maksimal 30 karakter).');
    if (!name) throw new ValidationError(`Nama jenis cuti ${code} wajib diisi.`);
    if (seen.has(code)) throw new ValidationError(`Kode jenis cuti ${code} duplikat.`);
    seen.add(code);
    const maxRaw = raw?.max_consecutive_days;
    const typeMax = maxRaw === null || maxRaw === undefined || String(maxRaw).trim() === '' ? null : positiveInt(maxRaw, `Maksimal berturut-turut ${name}`, 1, 365);
    return { code, name, deducts_quota: Boolean(raw?.deducts_quota), is_active: raw?.is_active !== false, max_consecutive_days: typeMax, sort_order: index + 1 };
  });
  if (!types.some((type) => type.is_active)) throw new ValidationError('Minimal satu jenis cuti harus aktif.');

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      UPDATE "hr_leave_setting" SET "annual_quota_days" = ${quota}, "max_consecutive_days" = ${maxDays}, "updated_at" = CURRENT_TIMESTAMP
      WHERE "company_id" = ${companyId}`;
    for (const type of types) {
      await tx.$executeRaw`
        INSERT INTO "hr_leave_type" ("id", "company_id", "code", "name", "deducts_quota", "is_active", "max_consecutive_days", "sort_order")
        VALUES (${crypto.randomUUID()}, ${companyId}, ${type.code}, ${type.name}, ${type.deducts_quota}, ${type.is_active}, ${type.max_consecutive_days}, ${type.sort_order})
        ON CONFLICT ("company_id", "code") DO UPDATE SET
          "name" = EXCLUDED."name", "deducts_quota" = EXCLUDED."deducts_quota", "is_active" = EXCLUDED."is_active",
          "max_consecutive_days" = EXCLUDED."max_consecutive_days", "sort_order" = EXCLUDED."sort_order", "updated_at" = CURRENT_TIMESTAMP`;
    }
    // Jenis yang dihapus dari daftar: hapus bila belum dipakai, selain itu nonaktifkan agar riwayat tetap utuh.
    const codes = types.map((type) => type.code);
    await tx.$executeRaw`
      UPDATE "hr_leave_type" SET "is_active" = false, "updated_at" = CURRENT_TIMESTAMP
      WHERE "company_id" = ${companyId} AND "code" <> ALL(${codes}::text[])`;
    await tx.$executeRaw`
      DELETE FROM "hr_leave_type" t WHERE t."company_id" = ${companyId} AND t."code" <> ALL(${codes}::text[])
      AND NOT EXISTS (SELECT 1 FROM "hr_leave_detail" d WHERE d."company_id" = t."company_id" AND d."leave_type_code" = t."code")`;
  });
  return getLeaveSettings(companyId, tenantId);
}

export async function setLeaveQuotaOverride(companyId: string, userId: string, year: number, quotaDays: number | null): Promise<void> {
  await ensureLeaveTables();
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new ValidationError('Tahun tidak valid.');
  if (quotaDays === null) {
    await prisma.$executeRaw`DELETE FROM "hr_leave_quota_override" WHERE "company_id" = ${companyId} AND "user_id" = ${userId} AND "year" = ${year}`;
    return;
  }
  const quota = positiveInt(quotaDays, 'Kuota cuti', 0, 365);
  await prisma.$executeRaw`
    INSERT INTO "hr_leave_quota_override" ("company_id", "user_id", "year", "quota_days") VALUES (${companyId}, ${userId}, ${year}, ${quota})
    ON CONFLICT ("company_id", "user_id", "year") DO UPDATE SET "quota_days" = EXCLUDED."quota_days", "updated_at" = CURRENT_TIMESTAMP`;
}

// ---------------------------------------------------------------------------
// Saldo kuota
// ---------------------------------------------------------------------------

interface DetailRow {
  request_id: string;
  user_id: string;
  start_date: Date;
  end_date: Date;
  deducts_quota: boolean;
  status: string;
}

async function fetchActiveDetails(companyId: string, userId: string | null, excludeRequestId?: string | null): Promise<DetailRow[]> {
  const rows = await prisma.$queryRaw<DetailRow[]>`
    SELECT d."request_id", d."user_id", d."start_date", d."end_date", d."deducts_quota", t."status"
    FROM "hr_leave_detail" d
    JOIN "request_ticket" t ON t."id" = d."request_id"
    WHERE d."company_id" = ${companyId}
      AND t."cancelled_at" IS NULL
      AND t."status" = ANY(${[...PENDING_STATUSES, ...APPROVED_STATUSES]}::text[])
      AND (${userId}::text IS NULL OR d."user_id" = ${userId})
      AND (${excludeRequestId ?? null}::text IS NULL OR d."request_id" <> ${excludeRequestId ?? null})`;
  return rows;
}

function dayString(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function tally(rows: DetailRow[], year: number): { used: number; pending: number } {
  let used = 0;
  let pending = 0;
  for (const row of rows) {
    if (!row.deducts_quota) continue;
    const days = countWorkingDays(dayString(row.start_date), dayString(row.end_date), year);
    if (APPROVED_STATUSES.includes(row.status)) used += days;
    else pending += days;
  }
  return { used, pending };
}

async function resolveQuota(companyId: string, userId: string, year: number, defaultQuota: number): Promise<number> {
  const [override] = await prisma.$queryRaw<Array<{ quota_days: number }>>`
    SELECT "quota_days" FROM "hr_leave_quota_override" WHERE "company_id" = ${companyId} AND "user_id" = ${userId} AND "year" = ${year}`;
  return override ? Number(override.quota_days) : defaultQuota;
}

export async function getLeaveBalance(companyId: string, userId: string, year = currentWibYear(), excludeRequestId?: string | null): Promise<LeaveBalance> {
  const settings = await getLeaveSettings(companyId);
  const quota = await resolveQuota(companyId, userId, year, settings.annual_quota_days);
  const { used, pending } = tally(await fetchActiveDetails(companyId, userId, excludeRequestId), year);
  return { year, quota, used, pending, remaining: quota - used - pending };
}

// ---------------------------------------------------------------------------
// Validasi & pencatatan pengajuan
// ---------------------------------------------------------------------------

export interface ValidatedLeave {
  type: LeaveTypeRow;
  start_date: string;
  end_date: string;
  working_days: number;
}

export async function validateLeaveRequest(
  companyId: string,
  userId: string,
  input: { leave_type_code?: string | null; start_at: string | Date; end_at: string | Date },
  excludeRequestId?: string | null,
): Promise<ValidatedLeave> {
  const settings = await getLeaveSettings(companyId);
  const code = String(input.leave_type_code ?? '').trim().toUpperCase();
  const activeTypes = settings.types.filter((type) => type.is_active);
  const type = code ? activeTypes.find((item) => item.code === code) : activeTypes[0];
  if (!type) throw new ValidationError('Pilih jenis cuti yang valid.');

  const startDate = toWibDateString(input.start_at);
  const endDate = toWibDateString(input.end_at);
  if (endDate < startDate) throw new ValidationError('Tanggal selesai cuti harus sama dengan atau setelah tanggal mulai.');
  const workingDays = countWorkingDays(startDate, endDate);
  if (workingDays < 1) throw new ValidationError('Rentang tanggal yang dipilih tidak memuat hari kerja (Senin–Jumat).');

  const maxDays = type.max_consecutive_days ?? settings.max_consecutive_days;
  if (workingDays > maxDays) {
    throw new ValidationError(`Cuti ${type.name} maksimal ${maxDays} hari kerja berturut-turut. Pengajuan Anda ${workingDays} hari kerja.`);
  }

  const active = await fetchActiveDetails(companyId, userId, excludeRequestId);
  const overlap = active.find((row) => dayString(row.start_date) <= endDate && dayString(row.end_date) >= startDate);
  if (overlap) {
    throw new ValidationError(`Tanggal tersebut bertabrakan dengan pengajuan cuti lain (${dayString(overlap.start_date)} s/d ${dayString(overlap.end_date)}).`);
  }

  if (type.deducts_quota) {
    for (let year = Number(startDate.slice(0, 4)); year <= Number(endDate.slice(0, 4)); year += 1) {
      const needed = countWorkingDays(startDate, endDate, year);
      if (!needed) continue;
      const quota = await resolveQuota(companyId, userId, year, settings.annual_quota_days);
      const { used, pending } = tally(active, year);
      const remaining = quota - used - pending;
      if (needed > remaining) {
        throw new ValidationError(
          `Kuota cuti tahun ${year} tidak cukup. Sisa ${Math.max(remaining, 0)} hari (kuota ${quota}, terpakai ${used}, menunggu ${pending}), pengajuan butuh ${needed} hari kerja.`,
        );
      }
    }
  }
  return { type, start_date: startDate, end_date: endDate, working_days: workingDays };
}

export async function recordLeaveDetail(
  client: { $executeRaw: typeof prisma.$executeRaw },
  params: { requestId: string; companyId: string; userId: string; validated: ValidatedLeave },
): Promise<void> {
  const { requestId, companyId, userId, validated } = params;
  await client.$executeRaw`
    INSERT INTO "hr_leave_detail" ("request_id", "company_id", "user_id", "leave_type_code", "leave_type_name", "deducts_quota", "start_date", "end_date", "working_days")
    VALUES (${requestId}, ${companyId}, ${userId}, ${validated.type.code}, ${validated.type.name}, ${validated.type.deducts_quota},
            ${validated.start_date}::date, ${validated.end_date}::date, ${validated.working_days})
    ON CONFLICT ("request_id") DO UPDATE SET
      "leave_type_code" = EXCLUDED."leave_type_code",
      "leave_type_name" = EXCLUDED."leave_type_name",
      "deducts_quota" = EXCLUDED."deducts_quota",
      "start_date" = EXCLUDED."start_date",
      "end_date" = EXCLUDED."end_date",
      "working_days" = EXCLUDED."working_days"`;
}

export async function getLeaveDetailForRequest(requestId: string) {
  await ensureLeaveTables();
  const [row] = await prisma.$queryRaw<Array<{ user_id: string; company_id: string; start_date: Date; end_date: Date; working_days: number; deducts_quota: boolean; leave_type_code: string }>>`
    SELECT "user_id", "company_id", "start_date", "end_date", "working_days", "deducts_quota", "leave_type_code" FROM "hr_leave_detail" WHERE "request_id" = ${requestId}`;
  return row ?? null;
}

// ---------------------------------------------------------------------------
// Ringkasan
// ---------------------------------------------------------------------------

export async function getMyLeaveSummary(companyId: string, userId: string) {
  const settings = await getLeaveSettings(companyId);
  const balance = await getLeaveBalance(companyId, userId);
  return {
    max_consecutive_days: settings.max_consecutive_days,
    types: settings.types.filter((type) => type.is_active).map((type) => ({
      ...type,
      effective_max_days: type.max_consecutive_days ?? settings.max_consecutive_days,
    })),
    balance,
  };
}

export async function listLeaveBalances(companyId: string, year = currentWibYear()) {
  const settings = await getLeaveSettings(companyId);
  const [employees, overrides, details] = await Promise.all([
    prisma.master_employee.findMany({
      where: { company_id: companyId, employment_status: 'ACTIVE', user_id: { not: null } },
      select: { id: true, employee_number: true, employee_name: true, user_id: true },
      orderBy: { employee_name: 'asc' },
    }),
    prisma.$queryRaw<Array<{ user_id: string; quota_days: number }>>`
      SELECT "user_id", "quota_days" FROM "hr_leave_quota_override" WHERE "company_id" = ${companyId} AND "year" = ${year}`,
    fetchActiveDetails(companyId, null),
  ]);
  const overrideByUser = new Map(overrides.map((row) => [row.user_id, Number(row.quota_days)]));
  const detailsByUser = new Map<string, DetailRow[]>();
  for (const row of details) detailsByUser.set(row.user_id, [...(detailsByUser.get(row.user_id) ?? []), row]);
  return {
    year,
    default_quota: settings.annual_quota_days,
    rows: employees.map((employee) => {
      const userId = employee.user_id as string;
      const quota = overrideByUser.get(userId) ?? settings.annual_quota_days;
      const { used, pending } = tally(detailsByUser.get(userId) ?? [], year);
      return {
        employee_id: employee.id,
        user_id: userId,
        employee_number: employee.employee_number,
        employee_name: employee.employee_name || employee.employee_number,
        quota,
        has_override: overrideByUser.has(userId),
        used,
        pending,
        remaining: quota - used - pending,
      };
    }),
  };
}

/** Saat ACC: pastikan kuota masih cukup (mis. pengajuan lain sudah di-ACC lebih dulu). */
export async function assertLeaveQuotaStillAvailable(companyId: string, userId: string, requestId: string): Promise<void> {
  const detail = await getLeaveDetailForRequest(requestId);
  if (!detail || !detail.deducts_quota) return;
  const startDate = dayString(detail.start_date);
  const endDate = dayString(detail.end_date);
  const settings = await getLeaveSettings(companyId);
  const active = await fetchActiveDetails(companyId, userId, requestId);
  for (let year = Number(startDate.slice(0, 4)); year <= Number(endDate.slice(0, 4)); year += 1) {
    const needed = countWorkingDays(startDate, endDate, year);
    if (!needed) continue;
    const quota = await resolveQuota(companyId, userId, year, settings.annual_quota_days);
    const { used, pending } = tally(active, year);
    if (needed > quota - used - pending) {
      throw new ValidationError(`Kuota cuti tahun ${year} karyawan tidak cukup untuk disetujui (sisa ${Math.max(quota - used - pending, 0)} hari, dibutuhkan ${needed}). Tolak pengajuan atau tambah kuota karyawan.`);
    }
  }
}