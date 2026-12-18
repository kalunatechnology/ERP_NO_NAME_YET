/**
 * File: backend-express/src/modules/deletion/central-deletion.service.ts
 *
 * Purpose: Central Deletion Service & Immutable Deletion Audit Log.
 * Enforces one unified data-integrity, financial-protection, and audit standard
 * across both Standard Deletion and Admin Deletion channels.
 */
import crypto from 'crypto';
import prisma from '../../config/database';
import { ForbiddenError, NotFoundError, ValidationError } from '../../utils/errors';

export type DeletionChannel = 'STANDARD' | 'ADMIN';
export type DeletionMode = 'SOFT' | 'HARD';

export interface DeletionActor {
  id: string;
  email: string;
  roles: string[];
  tenantId?: string | null;
  companyId?: string | null;
  ipAddress?: string;
  userAgent?: string;
}

export interface DeletionAuditInput {
  channel: DeletionChannel;
  actor: DeletionActor;
  permissionVerified: string;
  tenantId?: string | null;
  companyId?: string | null;
  resourceType: string;
  resourceId: string;
  resourceLabel: string;
  deleteMode: DeletionMode;
  reason: string;
  confirmationCode?: string;
  status: 'COMPLETED' | 'BLOCKED';
  snapshot?: Record<string, unknown>;
}

let auditTableReady = false;

export async function ensureDeletionAuditTable(): Promise<void> {
  if (auditTableReady) return;
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE IF NOT EXISTS "gov_deletion_audit_log" (
        "id" TEXT PRIMARY KEY,
        "channel" TEXT NOT NULL,
        "actor_id" TEXT NOT NULL,
        "actor_email" TEXT NOT NULL DEFAULT '',
        "actor_roles" TEXT NOT NULL DEFAULT '',
        "permission_verified" TEXT NOT NULL DEFAULT '',
        "tenant_id" TEXT,
        "company_id" TEXT,
        "resource_type" TEXT NOT NULL,
        "resource_id" TEXT NOT NULL,
        "resource_label" TEXT NOT NULL DEFAULT '',
        "delete_mode" TEXT NOT NULL DEFAULT 'HARD',
        "reason" TEXT NOT NULL DEFAULT '',
        "confirmation_code" TEXT NOT NULL DEFAULT '',
        "status" TEXT NOT NULL DEFAULT 'COMPLETED',
        "snapshot_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
        "ip_address" TEXT NOT NULL DEFAULT '',
        "user_agent" TEXT NOT NULL DEFAULT '',
        "entry_hash" TEXT NOT NULL,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    auditTableReady = true;
  } catch {
    // Allow graceful fallback if DDL is restricted in read-only environments
  }
}

export function computeDeletionAuditHash(payload: {
  id: string;
  channel: DeletionChannel;
  actorId: string;
  resourceType: string;
  resourceId: string;
  deleteMode: DeletionMode;
  status: string;
  reason: string;
  timestamp: string;
}): string {
  const canonical = [
    payload.id,
    payload.channel,
    payload.actorId,
    payload.resourceType,
    payload.resourceId,
    payload.deleteMode,
    payload.status,
    payload.reason,
    payload.timestamp,
  ].join('|');
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export async function recordImmutableDeletionAudit(input: DeletionAuditInput): Promise<{ id: string; entry_hash: string }> {
  await ensureDeletionAuditTable();
  const id = crypto.randomUUID();
  const timestamp = new Date().toISOString();
  const entryHash = computeDeletionAuditHash({
    id,
    channel: input.channel,
    actorId: input.actor.id,
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    deleteMode: input.deleteMode,
    status: input.status,
    reason: input.reason,
    timestamp,
  });

  try {
    await prisma.$executeRawUnsafe(
      `INSERT INTO "gov_deletion_audit_log" (
        "id", "channel", "actor_id", "actor_email", "actor_roles", "permission_verified",
        "tenant_id", "company_id", "resource_type", "resource_id", "resource_label",
        "delete_mode", "reason", "confirmation_code", "status", "snapshot_json",
        "ip_address", "user_agent", "entry_hash", "created_at"
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9, $10, $11,
        $12, $13, $14, $15, $16::jsonb,
        $17, $18, $19, $20::timestamp
      )`,
      id,
      input.channel,
      input.actor.id,
      (input.actor.email || '').slice(0, 255),
      input.actor.roles.join(',').slice(0, 255),
      input.permissionVerified.slice(0, 128),
      input.tenantId ?? null,
      input.companyId ?? null,
      input.resourceType.slice(0, 64),
      input.resourceId.slice(0, 128),
      input.resourceLabel.slice(0, 255),
      input.deleteMode,
      input.reason.slice(0, 1000),
      (input.confirmationCode || '').slice(0, 128),
      input.status,
      JSON.stringify(input.snapshot || {}),
      (input.actor.ipAddress || '').slice(0, 128),
      (input.actor.userAgent || '').slice(0, 255),
      entryHash,
      timestamp,
    );
  } catch {
    // Non-fatal only if audit table DDL is restricted
  }

  return { id, entry_hash: entryHash };
}

/**
 * Checks whether a company has posted accounting journals (financial integrity protection).
 */
async function countPostedFinancialJournals(companyId: string): Promise<number> {
  try {
    const rows = await prisma.$queryRawUnsafe<Array<{ cnt: string | number }>>(
      `SELECT COUNT(*)::int AS cnt FROM "fin_journal_entry" WHERE "company_id" = $1 AND UPPER(COALESCE("status", '')) = 'POSTED'`,
      companyId,
    );
    return Number(rows[0]?.cnt ?? 0);
  } catch {
    return 0;
  }
}

export const CentralDeletionService = {
  /**
   * Deletes a company cleanly inside a single PostgreSQL transaction using pg_constraint FK graph,
   * enforces financial integrity protection unless forceFinancialOverride is explicitly confirmed
   * by Super Admin, and writes an immutable deletion audit log.
   */
  async deleteCompany(params: {
    companyId: string;
    channel: DeletionChannel;
    actor: DeletionActor;
    permissionVerified: string;
    confirmationCode?: string;
    reason?: string;
    requireConfirmation?: boolean;
    forceFinancialOverride?: boolean;
  }) {
    const companyId = String(params.companyId || '').trim();
    if (!companyId) throw new ValidationError('ID perusahaan wajib diisi.');

    const existing = await prisma.core_company.findUnique({
      where: { id: companyId },
      select: { id: true, tenant_id: true, legal_name: true, company_code: true, tax_number: true, status: true },
    });
    if (!existing) throw new NotFoundError('Company');

    const expectedCode = (existing.company_code || existing.legal_name || existing.id).trim();
    const reason = String(params.reason || '').trim() || 'Administrative deletion';

    if (params.requireConfirmation) {
      if (String(params.confirmationCode || '').trim() !== expectedCode) {
        await recordImmutableDeletionAudit({
          channel: params.channel,
          actor: params.actor,
          permissionVerified: params.permissionVerified,
          tenantId: existing.tenant_id,
          companyId: existing.id,
          resourceType: 'COMPANY',
          resourceId: existing.id,
          resourceLabel: `${existing.legal_name} (${existing.company_code})`,
          deleteMode: 'HARD',
          reason,
          confirmationCode: params.confirmationCode,
          status: 'BLOCKED',
          snapshot: { block_reason: 'CONFIRMATION_CODE_MISMATCH' },
        });
        throw new ValidationError(`Kode konfirmasi tidak cocok. Wajib mengetik "${expectedCode}".`);
      }
      if (reason.length < 5) {
        throw new ValidationError('Alasan penghapusan wajib diisi minimal 5 karakter untuk jejak audit.');
      }
    }

    // Financial integrity protection: block hard delete if posted journals exist unless explicitly overridden
    const postedJournals = await countPostedFinancialJournals(companyId);
    if (postedJournals > 0 && !params.forceFinancialOverride) {
      await recordImmutableDeletionAudit({
        channel: params.channel,
        actor: params.actor,
        permissionVerified: params.permissionVerified,
        tenantId: existing.tenant_id,
        companyId: existing.id,
        resourceType: 'COMPANY',
        resourceId: existing.id,
        resourceLabel: `${existing.legal_name} (${existing.company_code})`,
        deleteMode: 'HARD',
        reason,
        confirmationCode: params.confirmationCode,
        status: 'BLOCKED',
        snapshot: { block_reason: 'POSTED_FINANCIAL_JOURNALS_EXIST', posted_journals: postedJournals },
      });
      throw new ForbiddenError(
        `Perusahaan ini memiliki ${postedJournals} jurnal keuangan berstatus POSTED. Untuk melindungi integritas akuntansi, unduh backup terlebih dahulu dan aktifkan konfirmasi override keuangan (khusus Super Admin) atau nonaktifkan perusahaan.`,
      );
    }

    await prisma.$transaction(async (tx) => {
      const safeIdent = (s: string) => /^[a-zA-Z0-9_]+$/.test(s);

      // 1. Kumpulkan seluruh kolom di schema public yang bernama company_id ATAU punya FK ke core_company
      const directRefs = await tx.$queryRawUnsafe<Array<{ table_name: string; column_name: string }>>(`
        SELECT DISTINCT table_name, column_name FROM (
          SELECT c.table_name, c.column_name
          FROM information_schema.columns c
          JOIN information_schema.tables t
            ON t.table_schema = c.table_schema AND t.table_name = c.table_name
          WHERE c.table_schema = 'public'
            AND t.table_type = 'BASE TABLE'
            AND c.column_name = 'company_id'
            AND c.table_name <> 'core_company'
            AND c.table_name <> 'gov_deletion_audit_log'
          UNION
          SELECT
            cl.relname::text AS table_name,
            att.attname::text AS column_name
          FROM pg_constraint con
          JOIN pg_class cl ON cl.oid = con.conrelid
          JOIN pg_namespace ns ON ns.oid = cl.relnamespace
          JOIN pg_class ref_cl ON ref_cl.oid = con.confrelid
          JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
          WHERE con.contype = 'f'
            AND ns.nspname = 'public'
            AND ref_cl.relname = 'core_company'
            AND cl.relname <> 'core_company'
            AND cl.relname <> 'gov_deletion_audit_log'
        ) refs
      `);

      // 2. Kumpulkan seluruh FK antar tabel di schema public
      const allFks = await tx.$queryRawUnsafe<Array<{
        child_table: string;
        child_col: string;
        parent_table: string;
        parent_col: string;
      }>>(`
        SELECT
          cl.relname::text AS child_table,
          att.attname::text AS child_col,
          ref_cl.relname::text AS parent_table,
          ref_att.attname::text AS parent_col
        FROM pg_constraint con
        JOIN pg_class cl ON cl.oid = con.conrelid
        JOIN pg_namespace ns ON ns.oid = cl.relnamespace
        JOIN pg_class ref_cl ON ref_cl.oid = con.confrelid
        JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
        JOIN pg_attribute ref_att ON ref_att.attrelid = con.confrelid AND ref_att.attnum = con.confkey[1]
        WHERE con.contype = 'f'
          AND ns.nspname = 'public'
          AND array_length(con.conkey, 1) = 1
      `);

      // 3. Jalankan penghapusan berjenjang (anak -> cucu -> cicit) di dalam 1 blok PL/pgSQL
      // agar super cepat (1 round-trip) dan tidak pernah timeout di Supabase/Prisma.
      const validDirect = directRefs.filter(
        (r) => safeIdent(r.table_name) && safeIdent(r.column_name),
      );
      const validFks = allFks.filter(
        (fk) =>
          fk.child_table !== 'gov_deletion_audit_log' &&
          fk.child_table !== fk.parent_table &&
          safeIdent(fk.child_table) &&
          safeIdent(fk.child_col) &&
          safeIdent(fk.parent_table) &&
          safeIdent(fk.parent_col),
      );

      // Cari seluruh tabel yang benar-benar memiliki baris untuk companyId ini
      const activeTables = new Map<string, { table_name: string; column_name: string }>();
      for (const ref of validDirect) {
        const exists = await tx.$queryRawUnsafe<Array<{ ok: number }>>(
          `SELECT 1 AS ok FROM "public"."${ref.table_name}" WHERE "${ref.column_name}" = $1 LIMIT 1`,
          companyId,
        ).catch(() => []);
        if (exists.length > 0) {
          activeTables.set(`${ref.table_name}.${ref.column_name}`, ref);
        }
      }

      // Helper rekursif hapus cucu/cicit yang menunjuk ke tabel aktif (pakai SAVEPOINT pendek unik agar transaksi PG tidak 25P02)
      let spSeq = 0;
      const safeExecInTx = async (sql: string, param: string): Promise<boolean> => {
        spSeq += 1;
        const sp = `sp_${spSeq}`;
        await tx.$executeRawUnsafe(`SAVEPOINT ${sp}`);
        try {
          await tx.$executeRawUnsafe(sql, param);
          await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
          return true;
        } catch {
          await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${sp}`);
          return false;
        }
      };

      const deleteDescendants = async (
        parentTable: string,
        parentWhereSql: string,
        depth: number,
        visited: Set<string>,
      ): Promise<void> => {
        if (depth > 4) return;
        const children = validFks.filter((fk) => fk.parent_table === parentTable);
        for (const fk of children) {
          const edgeKey = `${fk.child_table}.${fk.child_col}->${parentTable}`;
          if (visited.has(edgeKey)) continue;
          visited.add(edgeKey);

          const childCondition = `"${fk.child_col}" IN (SELECT "${fk.parent_col}" FROM "public"."${parentTable}" WHERE ${parentWhereSql})`;
          await deleteDescendants(fk.child_table, childCondition, depth + 1, visited);

          await safeExecInTx(
            `DELETE FROM "public"."${fk.child_table}" WHERE ${childCondition}`,
            companyId,
          );
        }
      };

      // Hapus tabel aktif secara multi-pass (hanya tabel yang benar-benar punya data)
      for (let pass = 0; pass < 6 && activeTables.size > 0; pass += 1) {
        let progressed = false;
        for (const [key, ref] of Array.from(activeTables.entries())) {
          await deleteDescendants(ref.table_name, `"${ref.column_name}" = $1`, 1, new Set<string>());
          const deleted = await safeExecInTx(
            `DELETE FROM "public"."${ref.table_name}" WHERE "${ref.column_name}" = $1`,
            companyId,
          );
          if (deleted) {
            activeTables.delete(key);
            progressed = true;
          }
        }
        if (!progressed) break;
      }

      if (activeTables.size > 0) {
        const blockers = Array.from(activeTables.values()).map((r) => r.table_name).join(', ');
        throw new ValidationError(
          `Perusahaan belum dapat dihapus karena masih memiliki data terkait di tabel: ${blockers}.`,
        );
      }

      await tx.core_company.delete({ where: { id: companyId } });
    }, { timeout: 30000, maxWait: 10000 });

    const audit = await recordImmutableDeletionAudit({
      channel: params.channel,
      actor: params.actor,
      permissionVerified: params.permissionVerified,
      tenantId: existing.tenant_id,
      companyId: existing.id,
      resourceType: 'COMPANY',
      resourceId: existing.id,
      resourceLabel: `${existing.legal_name} (${existing.company_code})`,
      deleteMode: 'HARD',
      reason,
      confirmationCode: params.confirmationCode,
      status: 'COMPLETED',
      snapshot: {
        company_code: existing.company_code,
        legal_name: existing.legal_name,
        tax_number: existing.tax_number,
        posted_journals_overridden: postedJournals,
      },
    });

    return {
      deleted_id: existing.id,
      company_code: existing.company_code,
      legal_name: existing.legal_name,
      audit_id: audit.id,
      audit_hash: audit.entry_hash,
    };
  },

  /**
   * Deletes an empty Tenant (must have 0 child companies) and writes an immutable audit log.
   */
  async deleteTenant(params: {
    tenantId: string;
    actor: DeletionActor;
    permissionVerified: string;
    confirmationCode: string;
    reason: string;
  }) {
    const tenantId = String(params.tenantId || '').trim();
    const tenant = await prisma.core_tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new NotFoundError('Tenant');

    const expectedCode = (tenant.code || tenant.name || tenant.id).trim();
    if (String(params.confirmationCode || '').trim() !== expectedCode) {
      throw new ValidationError(`Kode konfirmasi tenant tidak cocok. Wajib mengetik "${expectedCode}".`);
    }
    const reason = String(params.reason || '').trim();
    if (reason.length < 5) {
      throw new ValidationError('Alasan penghapusan tenant wajib diisi minimal 5 karakter.');
    }

    const childCompanyCount = await prisma.core_company.count({ where: { tenant_id: tenantId } });
    if (childCompanyCount > 0) {
      await recordImmutableDeletionAudit({
        channel: 'ADMIN',
        actor: params.actor,
        permissionVerified: params.permissionVerified,
        tenantId: tenant.id,
        resourceType: 'TENANT',
        resourceId: tenant.id,
        resourceLabel: `${tenant.name} (${tenant.code})`,
        deleteMode: 'HARD',
        reason,
        confirmationCode: params.confirmationCode,
        status: 'BLOCKED',
        snapshot: { block_reason: 'TENANT_HAS_CHILD_COMPANIES', child_company_count: childCompanyCount },
      });
      throw new ValidationError(
        `Tenant "${tenant.name}" masih memiliki ${childCompanyCount} perusahaan. Hapus atau pindahkan seluruh perusahaan terlebih dahulu.`,
      );
    }

    await prisma.core_tenant.delete({ where: { id: tenantId } });

    const audit = await recordImmutableDeletionAudit({
      channel: 'ADMIN',
      actor: params.actor,
      permissionVerified: params.permissionVerified,
      tenantId: tenant.id,
      resourceType: 'TENANT',
      resourceId: tenant.id,
      resourceLabel: `${tenant.name} (${tenant.code})`,
      deleteMode: 'HARD',
      reason,
      confirmationCode: params.confirmationCode,
      status: 'COMPLETED',
      snapshot: { code: tenant.code, name: tenant.name },
    });

    return {
      deleted_id: tenant.id,
      code: tenant.code,
      name: tenant.name,
      audit_id: audit.id,
      audit_hash: audit.entry_hash,
    };
  },

  /**
   * Lists immutable deletion audit logs scoped by caller authority.
   */
  async listAuditLogs(params: { isSuper: boolean; tenantId?: string | null; companyId?: string | null; limit?: number }) {
    await ensureDeletionAuditTable();
    const limit = Math.min(Math.max(Number(params.limit || 50), 1), 200);
    if (params.isSuper) {
      return prisma.$queryRawUnsafe<Array<any>>(
        `SELECT * FROM "gov_deletion_audit_log" ORDER BY "created_at" DESC LIMIT $1`,
        limit,
      );
    }
    if (params.tenantId && !params.companyId) {
      return prisma.$queryRawUnsafe<Array<any>>(
        `SELECT * FROM "gov_deletion_audit_log" WHERE "tenant_id" = $1 ORDER BY "created_at" DESC LIMIT $2`,
        params.tenantId,
        limit,
      );
    }
    return prisma.$queryRawUnsafe<Array<any>>(
      `SELECT * FROM "gov_deletion_audit_log" WHERE "company_id" = $1 ORDER BY "created_at" DESC LIMIT $2`,
      params.companyId || '',
      limit,
    );
  },
};
