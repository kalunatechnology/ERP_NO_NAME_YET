/**
 * File: backend-express/src/modules/finance/finance.routes.ts
 *
 * Purpose: Implements Express API routing responsibilities for the finance domain.
 * Responsibility: Defines the executable contracts in this file and connects them to their callers without owning unrelated domain behavior.
 * Integration: Used through static imports, Express/Next framework discovery, or an explicit npm/script entry point as applicable.
 * Dependencies and side effects: See each documented function; database, browser storage, network, and response mutations are called out where present.
 */
import crypto from 'crypto';
import { Router, Request, Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { FinanceService } from './finance.service';
import { FinanceDocumentService } from './finance-document.service';
import { FinanceHardeningService } from './finance-hardening.service';
import { PeriodClosingService } from './period-closing.service';
import { AuditService } from '../core/audit.service';
import { createCrudRouter } from '../../utils/crud-factory';
import { enforceSoD, hasLevel1FinanceBypass, requireFinanceRole, requireSuperadmin } from '../../middleware/sod.middleware';
import { DocumentFSM } from '../../utils/fsm';
import { sendSuccess, sendError } from '../../utils/response';
import { RoleCode } from '../../types/roles';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../utils/errors';
import { CustomerPartyService } from '../projects/customer-party.service';
import { validateCustomerReceipt } from './customer-receipt.validation';
import { CustomerReceiptService } from './customer-receipt.service';
import { BudgetingService } from './budgeting.service';
import { hasModuleOverride } from '../../utils/module-permissions';
import { PayrollService } from './payroll.service';
import { RecurringExpenseService } from './recurring-expense.service';
import { InventoryGlBridgeService } from './inventory-gl-bridge.service';
import { getInventoryCashflowIntelligence } from './inventory-cashflow-forecast.service';

export const financeRouter = Router();

function activeCompanyId(req: Request): string {
  if (!req.companyId) throw new ForbiddenError('Company aktif wajib dipilih.');
  return req.companyId;
}

function parseFinanceDateQuery(value: unknown, label: string, includeFullDay = false): Date | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ValidationError(`${label} tidak valid.`);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new ValidationError(`${label} tidak valid.`);
  if (includeFullDay) date.setUTCHours(23, 59, 59, 999);
  return date;
}

function authenticatedFinanceUserId(req: Request): string {
  const userId = req.user?.id;
  if (!userId) {
    throw new ForbiddenError('Autentikasi user diperlukan untuk transaksi Finance.');
  }
  return userId;
}

async function assertFinancialDateOpen(req: Request, dateValue: unknown) {
  if (!dateValue) return;
  const date = dateValue instanceof Date ? dateValue : new Date(String(dateValue));
  if (Number.isNaN(date.getTime())) throw new ValidationError('Tanggal transaksi tidak valid.');
  await PeriodClosingService.assertPeriodOpen(date, activeCompanyId(req));
}

async function assertJournalEntryOpen(req: Request, entryId?: string | null) {
  if (!entryId) return;
  const entry = await prisma.fin_journal_entry.findFirst({
    where: { id: entryId, company_id: activeCompanyId(req) },
    select: { posting_date: true },
  });
  if (entry) await assertFinancialDateOpen(req, entry.posting_date);
}

async function assertBillingDocumentOpen(req: Request, documentId?: string | null) {
  if (!documentId) return;
  const document = await prisma.fin_billing_document.findFirst({
    where: { id: documentId, company_id: activeCompanyId(req) },
    select: { posting_date: true, invoice_date: true },
  });
  if (document) await assertFinancialDateOpen(req, document.posting_date ?? document.invoice_date);
}

async function assertBankStatementLineOpen(req: Request, lineId?: string | null) {
  if (!lineId) return;
  const line = await prisma.fin_bank_statement_line.findFirst({
    where: { id: lineId, company_id: activeCompanyId(req) },
    select: { transaction_date: true },
  });
  if (line) await assertFinancialDateOpen(req, line.transaction_date);
}

async function ensureScopedRecord(delegate: any, id: string, companyId: string, label: string): Promise<void> {
  const row = await delegate.findFirst({
    where: { id, company_id: companyId },
    select: { id: true },
  });
  if (!row) throw new NotFoundError(label);
}

/**
 * financeUserCount implements a named function within this file's Express API routing boundary.
 *
 * Input/output: Uses the typed parameters in the signature and returns the value or Promise produced by the implementation.
 * Dependencies: Calls only the imported services/utilities and local helpers referenced in its body.
 * Data/side effects: Reads or mutates Prisma model(s) `iam_role`, `iam_user_role`; transaction boundaries are exactly those visible in the body.
 * Failure behavior: Validation, authorization, persistence, or dependency errors are returned/thrown according to the existing caller contract.
 */
async function financeUserCount(companyId: string) {
  const financeRoles = await prisma.iam_role.findMany({ where: { role_code: RoleCode.FINANCE }, select: { id: true } });
  return prisma.iam_user_role.count({
    where: { company_id: companyId, role_id: { in: financeRoles.map((role) => role.id) } },
  });
}

type WipPostingReadiness = {
  entry_id: string;
  can_post: boolean;
  reason: 'READY' | 'MAKER_CHECKER_REQUIRED' | 'INVALID_STATUS';
  message: string;
};

function describeWipPostingReadiness(
  entry: { id: string; status: string; created_by_id: string | null },
  userId: string,
  allowSelfApproval = false,
): WipPostingReadiness {
  if (entry.status !== 'VALIDATED') {
    return {
      entry_id: entry.id,
      can_post: false,
      reason: 'INVALID_STATUS',
      message: entry.status === 'POSTED_TO_WIP'
        ? 'Cost entry ini sudah diposting ke WIP.'
        : `Cost entry berstatus ${entry.status}; hanya status VALIDATED yang dapat diposting ke WIP.`,
    };
  }

  if (!allowSelfApproval && entry.created_by_id === userId) {
    return {
      entry_id: entry.id,
      can_post: false,
      reason: 'MAKER_CHECKER_REQUIRED',
      message: 'Anda adalah pembuat cost entry ini. Sesuai kontrol Maker–Checker, posting WIP harus dilakukan oleh user Finance lain.',
    };
  }

  return {
    entry_id: entry.id,
    can_post: true,
    reason: 'READY',
    message: 'Cost entry siap diposting ke WIP.',
  };
}

/**
 * POST route handler: `/period-closings/request`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `fin_period_closing` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.post('/period-closings/request', requireFinanceRole([RoleCode.FINANCE]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.companyId) throw new ForbiddenError('Company aktif wajib dipilih.');
    const closingType = String(req.body.closing_type ?? 'MONTHLY').toUpperCase();
    const documentId = req.body.document_id ?? req.body.fiscal_year_id ?? null;
    const fiscalPeriodId = req.body.fiscal_period_id ?? null;
    if (closingType === 'MONTHLY' && !fiscalPeriodId) throw new ValidationError('fiscal_period_id wajib diisi.');
    if (closingType === 'YEAR_END' && !documentId) throw new ValidationError('fiscal_year_id wajib diisi.');
    if (closingType === 'MONTHLY') {
      const period = await prisma.fin_fiscal_period.findFirst({ where: { id: fiscalPeriodId, company_id: req.companyId }, select: { end_date: true, status: true } });
      if (!period) throw new NotFoundError('FiscalPeriod');
      if (period.status !== 'OPEN') throw new ValidationError(`Periode sudah berstatus ${period.status}.`);
      if (period.end_date && period.end_date.getTime() > Date.now()) throw new ValidationError('Periode belum berakhir; pengajuan penutupan tersedia setelah tanggal akhir periode.');
    }
    if (closingType === 'YEAR_END') {
      const fiscalYear = await prisma.fin_fiscal_year.findFirst({ where: { id: documentId, company_id: req.companyId }, select: { end_date: true, status: true } });
      if (!fiscalYear) throw new NotFoundError('FiscalYear');
      if (fiscalYear.status !== 'OPEN') throw new ValidationError(`Tahun fiskal berstatus ${fiscalYear.status}.`);
      if (fiscalYear.end_date && fiscalYear.end_date.getTime() > Date.now()) throw new ValidationError('Tahun fiskal belum berakhir; tutup buku tahunan tersedia setelah tanggal akhir tahun fiskal.');
      const openPeriods = await prisma.fin_fiscal_period.count({ where: { fiscal_year_id: documentId, company_id: req.companyId, status: { not: 'CLOSED' } } });
      if (openPeriods > 0) throw new ValidationError(`Masih ada ${openPeriods} periode bulanan yang belum ditutup.`);
    }
    const record = await prisma.fin_period_closing.create({
      data: {
        tenant_id: req.user?.tenant_id, company_id: req.companyId, created_by_id: req.user?.id,
        requested_by: req.user?.id, fiscal_period_id: fiscalPeriodId, document_id: documentId,
        closing_type: closingType, status: 'PENDING_APPROVAL', started_at: new Date(),
      }
    });
    sendSuccess(res.status(201), record);
  } catch (err) { next(err); }
});

financeRouter.get('/period-closings', async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.companyId) throw new ForbiddenError('Company aktif wajib dipilih.');
    const records = await prisma.fin_period_closing.findMany({
      where: { company_id: req.companyId },
      orderBy: { created_at: 'desc' },
      take: 100,
    });
    sendSuccess(res, records);
  } catch (err) { next(err); }
});

/**
 * POST route handler: `/period-closings/:id/approve`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `fin_period_closing` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.post('/period-closings/:id/approve', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try {
    const record = await prisma.fin_period_closing.findFirst({ where: { id: req.params.id, company_id: req.companyId } });
    if (!record) throw new NotFoundError('Period closing');
    if (record.status !== 'PENDING_APPROVAL') throw new ValidationError(`Closing berstatus ${record.status}.`);
    if (!hasLevel1FinanceBypass(req.user) && record.requested_by === req.user?.id) {
      throw new ForbiddenError('Requester tidak boleh menyetujui closing yang sama.');
    }
    const updated = await prisma.fin_period_closing.update({
      where: { id: record.id }, data: {
        status: 'APPROVED', approved_by: req.user?.id, approved_at: new Date(),
      }
    });
    sendSuccess(res, updated);
  } catch (err) { next(err); }
});

/**
 * POST route handler: `/period-closings/:id/execute`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `fin_period_closing` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.post('/period-closings/:id/execute', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try {
    if (!req.companyId) throw new ForbiddenError('Company aktif wajib dipilih.');
    const record = await prisma.fin_period_closing.findFirst({ where: { id: req.params.id, company_id: req.companyId } });
    if (!record) throw new NotFoundError('Period closing');
    if (record.status !== 'APPROVED' || !record.approved_by) throw new ValidationError('Closing belum disetujui Finance.');
    const count = await financeUserCount(req.companyId);
    if (!hasLevel1FinanceBypass(req.user) && count >= 2 && (record.approved_by === req.user?.id || record.requested_by === req.user?.id)) {
      throw new ForbiddenError('Company dengan dua atau lebih user Finance wajib memisahkan requester, approver, dan executor.');
    }
    const result = record.closing_type === 'YEAR_END'
      ? await PeriodClosingService.executeYearEndClosing(record.document_id!, req.companyId, authenticatedFinanceUserId(req))
      : await PeriodClosingService.closeFiscalPeriod(record.fiscal_period_id!, authenticatedFinanceUserId(req), req.companyId);
    await prisma.fin_period_closing.update({
      where: { id: record.id }, data: {
        status: 'COMPLETED', executed_by: req.user?.id, completed_at: new Date(),
      }
    });
    sendSuccess(res, { closing_request_id: record.id, ...result });
  } catch (err) { next(err); }
});

// =============================================================================
// CHART OF ACCOUNTS
// =============================================================================

/**
 * POST route handler: `/accounts/setup-standard`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.post('/accounts/setup-standard', requireFinanceRole([RoleCode.FINANCE]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const map = await FinanceService.ensureStandardCOA(activeCompanyId(req));
    sendSuccess(res, { accounts_created_or_found: map.size, coa: Array.from(map.values()) });
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// COMPUTED BALANCE ENGINE
// =============================================================================

/**
 * GET route handler: `/accounts/:id/balance`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.get('/accounts/:id/balance', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await FinanceService.getAccountBalance(req.params.id, activeCompanyId(req));
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
});

/**
 * GET route handler: `/bank-accounts/:id/balance`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.get('/bank-accounts/:id/balance', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await FinanceService.getBankAccountBalance(req.params.id, activeCompanyId(req));
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
});

// Payroll employee and run management. Salary is accrued to GL first; net salary
// payment is a separate bank transaction so statutory liabilities remain payable.
financeRouter.get('/payroll/employees', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try { sendSuccess(res, await PayrollService.listEmployees(activeCompanyId(req))); } catch (err) { next(err); }
});
financeRouter.post('/payroll/employees', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try { sendSuccess(res, await PayrollService.createEmployee(activeCompanyId(req), req.tenantId ?? null, authenticatedFinanceUserId(req), req.body), 201); } catch (err) { next(err); }
});
financeRouter.put('/payroll/employees/:id', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try { sendSuccess(res, await PayrollService.updateEmployee(activeCompanyId(req), req.params.id, req.body)); } catch (err) { next(err); }
});
financeRouter.get('/payroll/runs', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try { sendSuccess(res, await PayrollService.listRuns(activeCompanyId(req))); } catch (err) { next(err); }
});
financeRouter.post('/payroll/runs', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try { sendSuccess(res, await PayrollService.createRun(activeCompanyId(req), req.tenantId ?? null, authenticatedFinanceUserId(req), req.body), 201); } catch (err) { next(err); }
});
financeRouter.put('/payroll/runs/:id', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    await ensureScopedRecord(prisma.fin_payroll_run, req.params.id, companyId, 'Payroll run');
    sendSuccess(res, await PayrollService.createRun(companyId, req.tenantId ?? null, authenticatedFinanceUserId(req), req.body, req.params.id));
  } catch (err) { next(err); }
});
financeRouter.delete('/payroll/runs/:id', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try { sendSuccess(res, await PayrollService.deleteRun(activeCompanyId(req), req.params.id, 'FINANCE')); } catch (err) { next(err); }
});
financeRouter.post('/payroll/runs/:id/submit', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try { sendSuccess(res, await PayrollService.setStatus(activeCompanyId(req), req.params.id, authenticatedFinanceUserId(req), 'SUBMIT')); } catch (err) { next(err); }
});
financeRouter.post('/payroll/runs/:id/approve', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try { sendSuccess(res, await PayrollService.setStatus(activeCompanyId(req), req.params.id, authenticatedFinanceUserId(req), 'APPROVE')); } catch (err) { next(err); }
});
financeRouter.post('/payroll/runs/:id/post', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try { sendSuccess(res, await PayrollService.post(activeCompanyId(req), req.tenantId ?? null, req.params.id, authenticatedFinanceUserId(req))); } catch (err) { next(err); }
});
financeRouter.post('/payroll/runs/:id/pay', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try { sendSuccess(res, await PayrollService.pay(activeCompanyId(req), req.tenantId ?? null, req.params.id, authenticatedFinanceUserId(req), req.body)); } catch (err) { next(err); }
});

financeRouter.get('/recurring-expenses/rules', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try { sendSuccess(res, await RecurringExpenseService.list(activeCompanyId(req))); } catch (err) { next(err); }
});
financeRouter.get('/recurring-expenses/runs', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try { sendSuccess(res, await RecurringExpenseService.listRuns(activeCompanyId(req))); } catch (err) { next(err); }
});
financeRouter.post('/recurring-expenses/generate', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try { sendSuccess(res, await RecurringExpenseService.generate(activeCompanyId(req), req.tenantId ?? null, authenticatedFinanceUserId(req), req.body.through_date), 201); } catch (err) { next(err); }
});
financeRouter.post('/recurring-expenses/rules', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try { sendSuccess(res, await RecurringExpenseService.save(activeCompanyId(req), req.tenantId ?? null, authenticatedFinanceUserId(req), req.body), 201); } catch (err) { next(err); }
});
financeRouter.put('/recurring-expenses/rules/:id', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    await ensureScopedRecord(prisma.fin_recurring_payment_rule, req.params.id, companyId, 'Recurring expense rule');
    sendSuccess(res, await RecurringExpenseService.save(companyId, req.tenantId ?? null, authenticatedFinanceUserId(req), req.body, req.params.id));
  } catch (err) { next(err); }
});

// =============================================================================
// JOURNAL ACTIONS
// =============================================================================

/**
 * POST route handler: `/journal-entries/:id/post`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.post(
  '/journal-entries/:id/post',
  requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]),
  enforceSoD({
    getCreatorId: async (req) => {
      const entry = await prisma.fin_journal_entry.findFirst({
        where: { id: req.params.id, company_id: req.companyId },
        select: { created_by_id: true },
      });
      return entry?.created_by_id ?? null;
    },
    action: 'post',
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await FinanceService.postJournalEntry(req.params.id, activeCompanyId(req));
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  },
);

// REVERSAL / STORNO — membutuhkan SoD: penyetuju ≠ pembuat
/**
 * POST `/journal-entries/:id/reverse` handler registered on this router.
 *
 * Authentication/authorization: inherits the global authenticated tenant, module entitlement, RBAC, idempotency, and audit pipeline plus middleware supplied in this call.
 * Request/response: consumes the parameters/body referenced by the callback, preserves its current status/payload contract, and forwards unexpected errors through `next` where provided.
 * Persistence and state changes are limited to the Prisma/service operations visible in this handler; financial terminal-state and SoD rules remain authoritative.
 */
financeRouter.post(
  '/journal-entries/:id/reverse',
  requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]),
  enforceSoD({
    getCreatorId: async (req) => {
      const entry = await prisma.fin_journal_entry.findFirst({ where: { id: req.params.id, company_id: req.companyId } });
      return (entry as any)?.created_by_id ?? null;
    },
    action: 'reverse',
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { reason } = req.body;
      if (!reason || String(reason).trim().length < 5) {
        return sendError(res, 'Alasan reversal wajib diisi minimal 5 karakter.', 400);
      }
      const result = await FinanceService.reverseJournalEntry(
        req.params.id,
        reason,
        req.user?.id ?? 'unknown',
        activeCompanyId(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  },
);

// =============================================================================
// TRIAL BALANCE & FINANCIAL REPORTS
// =============================================================================

/**
 * GET route handler: `/trial-balance`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.get('/trial-balance', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const startDate = parseFinanceDateQuery(req.query.start_date, 'Tanggal mulai laporan');
    const endDate = parseFinanceDateQuery(req.query.end_date, 'Tanggal akhir laporan', true);
    if (startDate && endDate && startDate > endDate) throw new ValidationError('Tanggal mulai laporan harus sebelum tanggal akhir.');
    const result = await FinanceService.getTrialBalance(activeCompanyId(req), endDate);
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
});

/**
 * GET route handler: `/profit-and-loss`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.get('/profit-and-loss', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const startDate = parseFinanceDateQuery(req.query.start_date, 'Tanggal mulai laporan');
    const endDate = parseFinanceDateQuery(req.query.end_date, 'Tanggal akhir laporan', true);
    if (startDate && endDate && startDate > endDate) throw new ValidationError('Tanggal mulai laporan harus sebelum tanggal akhir.');
    const result = await FinanceService.getProfitAndLoss(activeCompanyId(req), startDate, endDate);
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
});

/**
 * GET route handler: `/balance-sheet`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.get('/balance-sheet', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const asOfDate = parseFinanceDateQuery(req.query.as_of_date, 'Tanggal laporan', true);
    const result = await FinanceService.getBalanceSheet(activeCompanyId(req), asOfDate);
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// INTERNAL FUND TRANSFER (Via Cash in Transit 1140)
// =============================================================================

/**
 * POST `/bank-accounts/internal-transfer` handler registered on this router.
 *
 * Authentication/authorization: inherits the global authenticated tenant, module entitlement, RBAC, idempotency, and audit pipeline plus middleware supplied in this call.
 * Request/response: consumes the parameters/body referenced by the callback, preserves its current status/payload contract, and forwards unexpected errors through `next` where provided.
 * Persistence and state changes are limited to the Prisma/service operations visible in this handler; financial terminal-state and SoD rules remain authoritative.
 */
financeRouter.post(
  '/bank-accounts/internal-transfer',
  requireFinanceRole([RoleCode.FINANCE]),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { from_bank_account_id, to_bank_account_id, amount, description, reference_number } = req.body;
      if (!from_bank_account_id || !to_bank_account_id || !amount || !description) {
        return sendError(res, 'from_bank_account_id, to_bank_account_id, amount, dan description wajib diisi.', 400);
      }
      if (!req.companyId) {
        return sendError(res, 'companyId tidak ditemukan pada context request.', 400);
      }
      const result = await FinanceService.executeInternalTransfer({
        fromBankAccountId: from_bank_account_id,
        toBankAccountId: to_bank_account_id,
        amount: Number(amount),
        description,
        companyId: req.companyId,
        executedByUserId: req.user?.id ?? 'unknown',
        referenceNumber: reference_number,
      });
      sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  },
);

// =============================================================================
// BANKING: Statement Import & Reconciliation
// =============================================================================

/**
 * POST route handler: `/bank-accounts/:id/import-statement`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.post('/bank-accounts/:id/import-statement', requireFinanceRole([RoleCode.FINANCE]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    await ensureScopedRecord(prisma.fin_bank_account, req.params.id, companyId, 'Bank account');
    const { statement_date, lines } = req.body;
    if (!statement_date || !Array.isArray(lines)) {
      return sendError(res, 'statement_date dan lines[] wajib diisi.', 400);
    }
    if (lines.length > 5000) throw new ValidationError('Maksimal 5.000 baris per import statement.');
    await assertFinancialDateOpen(req, statement_date);
    for (const line of lines) await assertFinancialDateOpen(req, line?.transaction_date ?? statement_date);
    const result = await FinanceService.importBankStatement(
      req.params.id,
      new Date(statement_date),
      lines,
      companyId,
    );
    sendSuccess(res, result, 201);
  } catch (err) {
    next(err);
  }
});

/**
 * POST `/bank-statement-lines/:id/reconcile` handler registered on this router.
 *
 * Authentication/authorization: inherits the global authenticated tenant, module entitlement, RBAC, idempotency, and audit pipeline plus middleware supplied in this call.
 * Request/response: consumes the parameters/body referenced by the callback, preserves its current status/payload contract, and forwards unexpected errors through `next` where provided.
 * Persistence and state changes are limited to the Prisma/service operations visible in this handler; financial terminal-state and SoD rules remain authoritative.
 */
financeRouter.post(
  '/bank-statement-lines/:id/reconcile',
  requireFinanceRole([RoleCode.FINANCE]),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = activeCompanyId(req);
      await ensureScopedRecord(prisma.fin_bank_statement_line, req.params.id, companyId, 'Bank statement line');
      const { payment_id, journal_line_id, matched_amount, match_type } = req.body;
      if (!matched_amount || !match_type) {
        return sendError(res, 'matched_amount dan match_type wajib diisi.', 400);
      }
      await assertBankStatementLineOpen(req, req.params.id);
      if (payment_id) {
        const payment = await prisma.fin_payment.findFirst({ where: { id: payment_id, company_id: activeCompanyId(req) }, select: { payment_date: true } });
        if (!payment) throw new NotFoundError('Payment');
        await assertFinancialDateOpen(req, payment.payment_date);
      }
      if (journal_line_id) await assertJournalEntryOpen(req, (await prisma.fin_journal_line.findFirst({ where: { id: journal_line_id, company_id: activeCompanyId(req) }, select: { journal_entry_id: true } }))?.journal_entry_id);
      const result = await FinanceService.reconcileBankTransaction({
        statementLineId: req.params.id,
        paymentId: payment_id,
        journalLineId: journal_line_id,
        matchedAmount: Number(matched_amount),
        matchType: match_type,
        reconciledByUserId: req.user?.id ?? 'unknown',
        companyId: activeCompanyId(req),
      });
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  },
);

// =============================================================================
// TAX SUMMARY
// =============================================================================

/**
 * GET route handler: `/tax-summary`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.get('/tax-summary', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await FinanceService.getTaxSummary(activeCompanyId(req));
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// PROJECT FUNDING (SoD + FSM Protected)
// =============================================================================

/**
 * POST route handler: `/project-fundings/:id/decide`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.post(
  '/project-fundings/:id/decide',
  requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]),
  enforceSoD({
    getCreatorId: async (req) => {
      const funding = await prisma.fin_project_funding.findFirst({
        where: { id: req.params.id, company_id: req.companyId },
        select: { created_by_id: true, requested_by_id: true },
      });
      return (funding as any)?.created_by_id ?? (funding as any)?.requested_by_id ?? null;
    },
    action: 'decide',
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const decision = req.body.decision ?? (req.body.action === 'approve' ? 'APPROVED' : 'REJECTED');
      const result = await FinanceService.decideFunding(
        req.params.id,
        decision,
        req.body.remarks ?? '',
        req.user?.id,
        activeCompanyId(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  },
);

/**
 * POST route handler: `/project-fundings/:id/draw`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `fin_project_funding` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.post(
  '/project-fundings/:id/draw',
  requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]),
  enforceSoD({
    getCreatorId: async (req) => {
      const funding = await prisma.fin_project_funding.findFirst({
        where: { id: req.params.id, company_id: req.companyId },
        select: { created_by_id: true, requested_by_id: true },
      });
      return (funding as any)?.created_by_id ?? (funding as any)?.requested_by_id ?? null;
    },
    action: 'draw',
  }),
  async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    await ensureScopedRecord(prisma.fin_project_funding, req.params.id, companyId, 'ProjectFunding');
    const userId = req.user?.id || 'system';
    const bankAccountId = String(req.body?.bank_account_id ?? '').trim();
    const referenceNumber = String(req.body?.reference_number ?? '').trim() || `FUND-DRAW-${req.params.id.slice(0, 8)}-${Date.now()}`;
    const remarks = String(req.body?.remarks ?? '').trim();
    if (!bankAccountId) {
      throw new ValidationError('Rekening kas/bank sumber pencairan funding wajib dipilih.');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const funding = await tx.fin_project_funding.findFirst({
        where: { id: req.params.id, company_id: companyId },
      });
      if (!funding) throw new NotFoundError('ProjectFunding');

      // Idempotency guard jika sudah DRAWN dan sudah punya jurnal
      const existingTx = await tx.fin_project_funding_transaction.findFirst({
        where: { project_funding_id: funding.id, company_id: companyId },
      });
      if (funding.status === 'DRAWN' && existingTx?.journal_entry_id) {
        return funding;
      }

      const fsm = new DocumentFSM('FUND_REQUEST');
      const { nextState } = fsm.apply(funding.status as any, 'draw');

      const amount = Number(funding.approved_limit ?? funding.requested_amount ?? 0);
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new ValidationError('Nominal funding harus lebih besar dari 0 untuk dicairkan.');
      }

      const bank = await tx.fin_bank_account.findFirst({
        where: { id: bankAccountId, company_id: companyId, status: 'ACTIVE' },
      });
      if (!bank || !bank.ledger_account_id) {
        throw new ValidationError('Rekening kas/bank aktif tidak ditemukan atau belum terhubung ke akun COA.');
      }

      const bankLedger = await tx.fin_account.findFirst({
        where: { id: bank.ledger_account_id, company_id: companyId, status: 'ACTIVE' },
      });
      const coaMap = await FinanceService.ensureStandardCOA(companyId, tx);
      const advanceAccount = coaMap.get('1140') ?? await tx.fin_account.findFirst({
        where: { company_id: companyId, account_code: '1140', status: 'ACTIVE' },
      });
      if (!bankLedger || !advanceAccount || bankLedger.id === advanceAccount.id) {
        throw new ValidationError('Akun kas/bank dan akun 1140 (Uang Muka & Cash in Transit) harus valid dan berbeda.');
      }

      const now = new Date();
      await PeriodClosingService.assertPeriodOpen(now, companyId);
      const journal = await FinanceService.ensureJournal(companyId, 'GJ', 'General Journal', 'GENERAL', tx);
      const sourceDoc = await FinanceDocumentService.ensure(tx, {
        tenantId: funding.tenant_id ?? req.tenantId ?? null,
        companyId,
        userId,
        documentType: 'PROJECT_FUNDING_DRAW',
        documentNumber: referenceNumber,
        documentDate: now,
        postingDate: now,
        status: 'POSTED',
      });

      const entryId = crypto.randomUUID();
      await tx.fin_journal_entry.create({
        data: {
          id: entryId,
          tenant_id: funding.tenant_id ?? req.tenantId ?? null,
          company_id: companyId,
          created_by_id: userId,
          journal_id: journal?.id ?? null,
          entry_number: referenceNumber,
          posting_date: now,
          description: `Pencairan Funding Proyek (${funding.purpose || funding.id})${remarks ? ` — ${remarks}` : ''}`,
          status: 'POSTED',
          source_document_id: sourceDoc.id,
        },
      });

      await tx.fin_journal_line.createMany({
        data: [
          {
            id: crypto.randomUUID(),
            tenant_id: funding.tenant_id ?? req.tenantId ?? null,
            company_id: companyId,
            created_by_id: userId,
            journal_entry_id: entryId,
            account_id: advanceAccount.id,
            project_id: funding.project_id ?? null,
            debit_base: new Prisma.Decimal(amount),
            credit_base: new Prisma.Decimal(0),
            transaction_amount: new Prisma.Decimal(amount),
          },
          {
            id: crypto.randomUUID(),
            tenant_id: funding.tenant_id ?? req.tenantId ?? null,
            company_id: companyId,
            created_by_id: userId,
            journal_entry_id: entryId,
            account_id: bankLedger.id,
            project_id: funding.project_id ?? null,
            debit_base: new Prisma.Decimal(0),
            credit_base: new Prisma.Decimal(amount),
            transaction_amount: new Prisma.Decimal(amount),
          },
        ],
      });

      const paymentId = crypto.randomUUID();
      await tx.fin_payment.create({
        data: {
          id: paymentId,
          tenant_id: funding.tenant_id ?? req.tenantId ?? null,
          company_id: companyId,
          created_by_id: userId,
          document_id: sourceDoc.id,
          bank_account_id: bank.id,
          payment_type: 'OUTGOING',
          payment_date: now,
          amount: new Prisma.Decimal(amount),
          payment_method: 'BANK_TRANSFER',
          reference_number: referenceNumber,
          journal_entry_id: entryId,
          status: 'POSTED',
          allocation_plan: { funding_id: funding.id, project_id: funding.project_id ?? null, remarks },
          executed_by_id: userId,
          executed_at: now,
          execution_reference: referenceNumber,
          execution_note: remarks || `Pencairan Funding Proyek: ${funding.purpose}`,
          failure_reason: '',
        },
      });

      await tx.fin_project_funding_transaction.create({
        data: {
          id: crypto.randomUUID(),
          tenant_id: funding.tenant_id ?? req.tenantId ?? null,
          company_id: companyId,
          created_by_id: userId,
          project_funding_id: funding.id,
          payment_id: paymentId,
          journal_entry_id: entryId,
          transaction_type: 'DISBURSEMENT',
          transaction_date: now,
          amount: new Prisma.Decimal(amount),
          outstanding_balance: new Prisma.Decimal(amount),
        },
      });

      return tx.fin_project_funding.update({
        where: { id: req.params.id },
        data: {
          status: nextState,
          document_id: sourceDoc.id,
          review_note: remarks || funding.review_note,
          updated_at: now,
        },
      });
    });

    sendSuccess(res, updated);
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// BILLING DOCUMENT ACTIONS (FSM + SoD Protected)
// =============================================================================

/**
 * POST route handler: `/billing-documents/:id/post`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.post('/billing-documents/:id/post', requireFinanceRole([RoleCode.FINANCE]), enforceSoD({
  getCreatorId: async (req) => {
    const doc = await prisma.fin_billing_document.findFirst({ where: { id: req.params.id, company_id: req.companyId }, select: { created_by_id: true, approved_by_id: true } });
    if (doc?.approved_by_id && doc.approved_by_id !== doc.created_by_id) return null;
    return doc?.created_by_id ?? null;
  },
  action: 'post-billing-document',
}), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const updated = await FinanceService.postBillingDocument(req.params.id, req.user?.id, activeCompanyId(req));
    sendSuccess(res, updated);
  } catch (err) {
    next(err);
  }
});

financeRouter.post('/billing-documents/:id/submit', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try {
    const doc = await prisma.fin_billing_document.findFirst({ where: { id: req.params.id, company_id: activeCompanyId(req) } });
    if (!doc) throw new NotFoundError('BillingDocument');
    await assertFinancialDateOpen(req, doc.posting_date ?? doc.invoice_date);
    const { nextState } = new DocumentFSM('BILLING').apply(doc.status as any, 'submit');
    sendSuccess(res, await prisma.fin_billing_document.update({ where: { id: doc.id }, data: { status: nextState } }));
  } catch (err) { next(err); }
});

/**
 * POST `/billing-documents/:id/verify` handler registered on this router.
 *
 * Authentication/authorization: inherits the global authenticated tenant, module entitlement, RBAC, idempotency, and audit pipeline plus middleware supplied in this call.
 * Request/response: consumes the parameters/body referenced by the callback, preserves its current status/payload contract, and forwards unexpected errors through `next` where provided.
 * Persistence and state changes are limited to the Prisma/service operations visible in this handler; financial terminal-state and SoD rules remain authoritative.
 */
financeRouter.post(
  '/billing-documents/:id/verify',
  requireFinanceRole([RoleCode.FINANCE]),
  enforceSoD({
    getCreatorId: async (req) => {
      const doc = await prisma.fin_billing_document.findFirst({ where: { id: req.params.id, company_id: req.companyId } });
      return (doc as any)?.created_by_id ?? null;
    },
    action: 'verify',
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doc = await prisma.fin_billing_document.findFirst({ where: { id: req.params.id, company_id: activeCompanyId(req) } });
      if (!doc) return sendError(res, 'Billing document tidak ditemukan.', 404);
      await assertFinancialDateOpen(req, doc.posting_date ?? doc.invoice_date);

      const fsm = new DocumentFSM('BILLING');
      const { nextState } = fsm.apply(doc.status as any, 'verify');

      const updated = await prisma.fin_billing_document.update({
        where: { id: req.params.id },
        data: { status: nextState },
      });
      sendSuccess(res, updated);
    } catch (err) {
      next(err);
    }
  },
);

/**
 * POST `/billing-documents/:id/approve` handler registered on this router.
 *
 * Authentication/authorization: inherits the global authenticated tenant, module entitlement, RBAC, idempotency, and audit pipeline plus middleware supplied in this call.
 * Request/response: consumes the parameters/body referenced by the callback, preserves its current status/payload contract, and forwards unexpected errors through `next` where provided.
 * Persistence and state changes are limited to the Prisma/service operations visible in this handler; financial terminal-state and SoD rules remain authoritative.
 */
financeRouter.post(
  '/billing-documents/:id/approve',
  requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]),
  enforceSoD({
    getCreatorId: async (req) => {
      const doc = await prisma.fin_billing_document.findFirst({ where: { id: req.params.id, company_id: req.companyId } });
      return (doc as any)?.created_by_id ?? null;
    },
    action: 'approve',
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doc = await prisma.fin_billing_document.findFirst({ where: { id: req.params.id, company_id: activeCompanyId(req) } });
      if (!doc) return sendError(res, 'Billing document tidak ditemukan.', 404);
      await assertFinancialDateOpen(req, doc.posting_date ?? doc.invoice_date);

      const fsm = new DocumentFSM('BILLING');
      const { nextState } = fsm.apply(doc.status as any, 'approve');

      const updated = await prisma.fin_billing_document.update({
        where: { id: req.params.id },
        data: { status: nextState, approved_by_id: req.user?.id, approved_at: new Date() },
      });
      sendSuccess(res, updated);
    } catch (err) {
      next(err);
    }
  },
);

/**
 * POST route handler: `/billing-documents/:id/reject`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `fin_billing_document` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.post('/billing-documents/:id/reject', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const doc = await prisma.fin_billing_document.findFirst({ where: { id: req.params.id, company_id: activeCompanyId(req) } });
    if (!doc) return sendError(res, 'Billing document tidak ditemukan.', 404);
    await assertFinancialDateOpen(req, doc.posting_date ?? doc.invoice_date);

    const fsm = new DocumentFSM('BILLING');
    const { nextState } = fsm.apply(doc.status as any, 'reject');

    const updated = await prisma.fin_billing_document.update({
      where: { id: req.params.id },
      data: { status: nextState },
    });
    sendSuccess(res, updated);
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// PROJECT COST & BILLING PROPOSAL COMMANDS
// =============================================================================

financeRouter.get('/project-options', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    const projects = await prisma.project_project.findMany({
      where: { company_id: companyId },
      // Finance uses this option list for both selectors and procurement-budget
      // monitoring, so include the approved project budget in the same scoped read.
      select: { id: true, project_code: true, project_name: true, budget_amount: true, customer_party_id: true, customer_name: true },
      orderBy: { project_name: 'asc' },
    });
    sendSuccess(res, projects);
  } catch (err) { next(err); }
});

financeRouter.get('/party-options', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    const requestedRole = String(req.query.role ?? '').trim().toUpperCase();
    const acceptedPartyTypes = requestedRole === 'VENDOR' || requestedRole === 'SUPPLIER'
      ? ['VENDOR', 'SUPPLIER']
      : requestedRole ? [requestedRole] : [];
    const roles = requestedRole
      ? await prisma.master_party_role.findMany({
        where: { company_id: companyId, active: true, role_type: { in: acceptedPartyTypes } },
        select: { party_id: true },
      })
      : [];
    const rolePartyIds = roles.map((role) => role.party_id).filter((id): id is string => Boolean(id));
    const parties = await prisma.master_party.findMany({
      where: {
        company_id: companyId,
        status: 'ACTIVE',
        ...(requestedRole
          ? { OR: [{ id: { in: rolePartyIds } }, { party_type: { in: acceptedPartyTypes } }] }
          : {}),
      },
      select: { id: true, party_code: true, party_type: true, legal_name: true, display_name: true },
      orderBy: { display_name: 'asc' },
    });
    sendSuccess(res, parties);
  } catch (err) { next(err); }
});

financeRouter.post(
  '/project-cost-entries/:id/validate',
  requireFinanceRole([RoleCode.FINANCE]),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = authenticatedFinanceUserId(req);
      const entry = await prisma.fin_project_cost_entry.findFirst({ where: { id: req.params.id, company_id: activeCompanyId(req) }, select: { transaction_date: true } });
      if (!entry) throw new NotFoundError('ProjectCostEntry');
      await assertFinancialDateOpen(req, entry.transaction_date);
      sendSuccess(
        res,
        await FinanceHardeningService.validateProjectCostEntry(
          req.params.id,
          userId,
          activeCompanyId(req),
        ),
      );
    } catch (err) { next(err); }
  },
);

financeRouter.get(
  '/project-cost-entries/wip-readiness',
  requireFinanceRole([RoleCode.FINANCE]),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = activeCompanyId(req);
      const userId = req.user?.id;
      if (!userId) throw new ForbiddenError('Autentikasi diperlukan untuk memeriksa kesiapan posting WIP.');
      const entryId = typeof req.query.entry_id === 'string' ? req.query.entry_id.trim() : '';
      const entries = await prisma.fin_project_cost_entry.findMany({
        where: {
          company_id: companyId,
          ...(entryId ? { id: entryId } : { status: { in: ['DRAFT', 'VALIDATED', 'POSTED_TO_WIP'] } }),
        },
        select: { id: true, status: true, created_by_id: true },
        take: entryId ? 1 : 200,
      });
      if (entryId && entries.length === 0) throw new NotFoundError('ProjectCostEntry');
      const allowSelfApproval = hasLevel1FinanceBypass(req.user);
      sendSuccess(res, entries.map((entry) => describeWipPostingReadiness(entry, userId, allowSelfApproval)));
    } catch (err) { next(err); }
  },
);

financeRouter.post(
  '/project-cost-entries/:id/post-to-wip',
  requireFinanceRole([RoleCode.FINANCE]),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = authenticatedFinanceUserId(req);
      const companyId = activeCompanyId(req);
      const entry = await prisma.fin_project_cost_entry.findFirst({
        where: { id: req.params.id, company_id: companyId },
        select: { id: true, status: true, created_by_id: true, transaction_date: true },
      });
      if (!entry) {
        throw new NotFoundError('ProjectCostEntry');
      }
      await assertFinancialDateOpen(req, entry.transaction_date);
      const readiness = describeWipPostingReadiness(entry, userId, hasLevel1FinanceBypass(req.user));
      if (!readiness.can_post) {
        return sendError(
          res,
          readiness.message,
          readiness.reason === 'INVALID_STATUS' ? 409 : 403,
        );
      }
      sendSuccess(
        res,
        await FinanceHardeningService.postProjectCostEntryToWip(
          req.params.id,
          String(req.body.credit_account_id ?? ''),
          userId,
          companyId,
        ),
      );
    } catch (err) { next(err); }
  },
);

financeRouter.post('/billing-proposals/:id/submit', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try {
    const proposal = await prisma.fin_billing_proposal.findFirst({ where: { id: req.params.id, company_id: activeCompanyId(req) } });
    if (!proposal) throw new NotFoundError('BillingProposal');
    if (proposal.status !== 'DRAFT') throw new ValidationError('Hanya billing proposal DRAFT yang dapat disubmit.');
    sendSuccess(res, await prisma.fin_billing_proposal.update({ where: { id: proposal.id }, data: { status: 'SUBMITTED', submitted_at: new Date() } }));
  } catch (err) { next(err); }
});

financeRouter.post(
  '/billing-proposals/:id/approve',
  requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]),
  enforceSoD({
    getCreatorId: async (req) => (await prisma.fin_billing_proposal.findFirst({ where: { id: req.params.id, company_id: req.companyId }, select: { created_by_id: true } }))?.created_by_id ?? null,
    action: 'approve-billing-proposal',
  }),
  async (req, res, next) => {
    try {
      const proposal = await prisma.fin_billing_proposal.findFirst({ where: { id: req.params.id, company_id: activeCompanyId(req) } });
      if (!proposal) throw new NotFoundError('BillingProposal');
      if (proposal.status !== 'SUBMITTED') throw new ValidationError('Hanya billing proposal SUBMITTED yang dapat disetujui.');
      sendSuccess(res, await prisma.fin_billing_proposal.update({ where: { id: proposal.id }, data: { status: 'APPROVED', approved_by_id: req.user?.id, approved_at: new Date() } }));
    } catch (err) { next(err); }
  },
);

financeRouter.post('/billing-proposals/:id/issue-billing-document', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try {
    const parseDate = (value: unknown) => value ? new Date(String(value)) : undefined;
    sendSuccess(res, await FinanceHardeningService.issueBillingDocument(req.params.id, {
      invoice_number: req.body.invoice_number,
      invoice_date: parseDate(req.body.invoice_date),
      due_date: parseDate(req.body.due_date),
      currency_id: req.body.currency_id,
      payment_term_id: req.body.payment_term_id,
    }, authenticatedFinanceUserId(req), activeCompanyId(req)));
  } catch (err) { next(err); }
});


financeRouter.post('/billing-proposals/:id/post-billing-document', requireFinanceRole([RoleCode.FINANCE]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const posted = await FinanceHardeningService.postIssuedBillingProposal(req.params.id, authenticatedFinanceUserId(req), activeCompanyId(req));
    sendSuccess(res, posted);
  } catch (err) { next(err); }
});
financeRouter.post('/billing-documents/:id/create-payment', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    await ensureScopedRecord(prisma.fin_billing_document, req.params.id, companyId, 'Billing document');
    sendSuccess(res, await FinanceHardeningService.createAndSubmitPayment(req.params.id, {
      amount: Number(req.body.amount), bank_account_id: String(req.body.bank_account_id ?? ''),
      payment_date: req.body.payment_date ? new Date(req.body.payment_date) : new Date(),
      reference_number: String(req.body.reference_number ?? req.body.reference ?? ''),
      payment_method: req.body.payment_method, description: req.body.description,
    }, authenticatedFinanceUserId(req), companyId), 201);
  } catch (err) { next(err); }
});

financeRouter.get('/tax-transactions/projection', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try { sendSuccess(res, await FinanceHardeningService.taxProjection(activeCompanyId(req), req.query)); }
  catch (err) { next(err); }
});

// =============================================================================
// PAYMENT ACTIONS (FSM Protected)
// =============================================================================

/**
 * POST route handler: `/payments/:id/submit`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `fin_payment` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.post('/payments/:id/submit', requireFinanceRole([RoleCode.FINANCE]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const payment = await prisma.fin_payment.findFirst({ where: { id: req.params.id, company_id: activeCompanyId(req) } });
    if (!payment) return sendError(res, 'Payment tidak ditemukan.', 404);
    await assertFinancialDateOpen(req, payment.payment_date);

    const fsm = new DocumentFSM('PAYMENT');
    const { nextState } = fsm.apply(payment.status as any, 'submit');
    if (payment.payment_type === 'CUSTOMER_RECEIPT') {
      if (payment.created_by_id !== authenticatedFinanceUserId(req)) throw new ForbiddenError('Penerimaan harus diajukan oleh Finance pembuat. Finance kedua bertugas Setujui & Posting.');
      validateCustomerReceipt({ ...payment, payment_date: payment.payment_date?.toISOString().slice(0, 10) });
    }
    const result = await prisma.fin_payment.updateMany({ where: { id: payment.id, company_id: activeCompanyId(req), status: payment.status }, data: { status: nextState, submitted_by_id: req.user?.id, submitted_at: new Date() } });
    if (!result.count) throw new ConflictError('Status payment berubah. Muat ulang sebelum mengajukan.');
    const updated = await prisma.fin_payment.findFirst({ where: { id: payment.id, company_id: activeCompanyId(req) } });
    sendSuccess(res, updated);
  } catch (err) {
    next(err);
  }
});

/**
 * POST `/payments/:id/approve` handler registered on this router.
 *
 * Authentication/authorization: inherits the global authenticated tenant, module entitlement, RBAC, idempotency, and audit pipeline plus middleware supplied in this call.
 * Request/response: consumes the parameters/body referenced by the callback, preserves its current status/payload contract, and forwards unexpected errors through `next` where provided.
 * Persistence and state changes are limited to the Prisma/service operations visible in this handler; financial terminal-state and SoD rules remain authoritative.
 */
financeRouter.post(
  '/payments/:id/approve',
  requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]),
  enforceSoD({
    getCreatorId: async (req) => {
      const payment = await prisma.fin_payment.findFirst({ where: { id: req.params.id, company_id: req.companyId } });
      return (payment as any)?.created_by_id ?? null;
    },
    action: 'approve',
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const payment = await prisma.fin_payment.findFirst({ where: { id: req.params.id, company_id: activeCompanyId(req) } });
      if (!payment) return sendError(res, 'Payment tidak ditemukan.', 404);
      await assertFinancialDateOpen(req, payment.payment_date);

      if (payment.payment_type === 'CUSTOMER_RECEIPT') CustomerReceiptService.assertReviewer(payment, authenticatedFinanceUserId(req), hasLevel1FinanceBypass(req.user));

      const fsm = new DocumentFSM('PAYMENT');
      const { nextState } = fsm.apply(payment.status as any, 'approve');

      const result = await prisma.fin_payment.updateMany({ where: { id: payment.id, company_id: activeCompanyId(req), status: payment.status }, data: { status: nextState, approved_by_id: req.user?.id, approved_at: new Date() } });
      if (!result.count) throw new ConflictError('Status payment berubah. Muat ulang sebelum menyetujui.');
      const updated = await prisma.fin_payment.findFirst({ where: { id: payment.id, company_id: activeCompanyId(req) } });
      sendSuccess(res, updated);
    } catch (err) {
      next(err);
    }
  },
);

/**
 * POST route handler: `/payments/:id/execute`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `fin_payment` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.get('/customer-receipts/summary', async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    const startDate = parseFinanceDateQuery(req.query.start_date, 'Tanggal mulai laporan');
    const endDate = parseFinanceDateQuery(req.query.end_date, 'Tanggal akhir laporan', true);
    if (startDate && endDate && startDate > endDate) throw new ValidationError('Tanggal mulai laporan harus sebelum tanggal akhir.');
    const paymentDateFilter = startDate || endDate ? { payment_date: { ...(startDate ? { gte: startDate } : {}), ...(endDate ? { lte: endDate } : {}) } } : {};
    const [posted, pendingCount, invoices] = await Promise.all([
      prisma.fin_payment.aggregate({ where: { company_id: companyId, payment_type: 'CUSTOMER_RECEIPT', status: 'POSTED', ...paymentDateFilter }, _sum: { amount: true }, _count: { id: true } }),
      prisma.fin_payment.count({ where: { company_id: companyId, payment_type: 'CUSTOMER_RECEIPT', status: { in: ['DRAFT', 'SUBMITTED', 'APPROVED'] }, ...paymentDateFilter } }),
      prisma.fin_billing_document.aggregate({ where: { company_id: companyId, billing_type: 'CUSTOMER_INVOICE', status: 'POSTED', ...(endDate ? { posting_date: { lte: endDate } } : {}) }, _sum: { outstanding_amount: true } }),
    ]);
    sendSuccess(res, { posted_amount: Number(posted._sum.amount ?? 0), posted_count: posted._count.id, pending_count: pendingCount, outstanding_amount: Number(invoices._sum.outstanding_amount ?? 0) });
  } catch (error) { next(error); }
});

financeRouter.get('/customer-receipts/workflow-readiness', async (req, res, next) => {
  try {
    const userId = authenticatedFinanceUserId(req);
    const companyId = activeCompanyId(req);
    const role = req.user?.active_role_code ?? req.user?.roles?.[0];
    const delegatedWrite = hasModuleOverride(req, 'FINANCE') && Boolean(req.moduleAccess?.allowWrite);
    const operates = role === RoleCode.FINANCE || delegatedWrite;
    const approves = operates || role === RoleCode.DIRECTOR;
    const ids = String(req.query.ids ?? '').split(',').filter(Boolean).slice(0, 100);
    const rows = await prisma.fin_payment.findMany({ where: { company_id: companyId, payment_type: 'CUSTOMER_RECEIPT', id: { in: ids } } });
    sendSuccess(res, rows.map(payment => {
      const action = payment.status === 'DRAFT' ? 'submit' : payment.status === 'SUBMITTED' ? operates ? 'approve-and-post' : role === RoleCode.DIRECTOR ? 'approve' : 'approve-and-post' : payment.status === 'APPROVED' ? 'post' : null;
      let message = payment.status === 'POSTED' ? 'Sudah dibukukan.' : 'Status ini tidak dapat diproses.';
      let allowed = false;
      if (action) {
        allowed = action === 'approve' ? approves : operates;
        message = allowed ? action === 'submit' ? 'Finance pertama mengajukan; Finance kedua menyetujui dan membukukan.' : 'Finance kedua dapat menyetujui dan memposting; tidak perlu Finance ketiga.' : 'Role aktif Anda tidak berwenang melakukan tahap ini.';
        if (action === 'submit' && payment.created_by_id !== userId) {
          allowed = false; message = 'Pengajuan dilakukan oleh Finance pembuat penerimaan.';
        }
        const enforceSoD = !hasLevel1FinanceBypass(req.user) && process.env.ERP_ENFORCE_IAM !== 'false' && process.env.ERP_ENFORCE_SOD !== 'false';
        if (enforceSoD && action !== 'submit' && (payment.created_by_id || payment.submitted_by_id) === userId) {
          allowed = false; message = 'Menunggu Finance kedua untuk Setujui & Posting. Pembuat tidak dapat memproses penerimaan sendiri.';
        }
      }
      return { receipt_id: payment.id, action, allowed, message };
    }));
  } catch (error) { next(error); }
});

financeRouter.post('/customer-receipts/:id/approve-and-post', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try {
    sendSuccess(res, await CustomerReceiptService.approveAndPost(req.params.id, authenticatedFinanceUserId(req), activeCompanyId(req), hasLevel1FinanceBypass(req.user)));
  } catch (error) { next(error); }
});

financeRouter.post('/customer-receipts/:id/post', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    const userId = authenticatedFinanceUserId(req);
    const payment = await prisma.fin_payment.findFirst({ where: { id: req.params.id, company_id: companyId, payment_type: 'CUSTOMER_RECEIPT' } });
    if (!payment) throw new NotFoundError('Penerimaan pelanggan');
    CustomerReceiptService.assertReviewer(payment, userId, hasLevel1FinanceBypass(req.user));
    sendSuccess(res, await CustomerReceiptService.post(payment.id, userId, companyId));
  } catch (error) { next(error); }
});

financeRouter.post('/payments/:id/execute', requireFinanceRole([RoleCode.FINANCE]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const payment = await prisma.fin_payment.findFirst({
      where: { id: req.params.id, company_id: activeCompanyId(req) },
      select: { created_by_id: true, submitted_by_id: true, approved_by_id: true, payment_date: true },
    });
    if (!payment) throw new NotFoundError('Payment');
    await assertFinancialDateOpen(req, payment.payment_date);
    const count = await financeUserCount(activeCompanyId(req));
    if (!hasLevel1FinanceBypass(req.user) && count >= 2 && [payment.created_by_id, payment.submitted_by_id, payment.approved_by_id].includes(req.user?.id ?? '')) {
      throw new ForbiddenError('Eksekutor payment harus berbeda dari pembuat, submitter, dan approver ketika tersedia minimal dua user Finance.');
    }
    sendSuccess(res, await FinanceHardeningService.executePayment(
      req.params.id, String(req.body.execution_reference ?? ''), authenticatedFinanceUserId(req), activeCompanyId(req),
    ));
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// PERIOD CLOSING & YEAR-END CLOSING (Fase 4)
// =============================================================================

// Status semua periode fiskal
/**
 * GET route handler: `/fiscal-periods/status`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `fin_fiscal_period` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
async function getFiscalPeriodsForCompany(companyId: string) {
  return prisma.fin_fiscal_period.findMany({
    where: { company_id: companyId },
    orderBy: [{ start_date: 'desc' }, { period_number: 'desc' }],
  });
}

financeRouter.get('/fiscal-periods/status', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const periods = await getFiscalPeriodsForCompany(companyId);
    sendSuccess(res, periods);
  } catch (err) { next(err); }
});

financeRouter.post('/fiscal-periods/initialize', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const periods = await getFiscalPeriodsForCompany(companyId);
    sendSuccess(res, periods);
  } catch (err) { next(err); }
});

/** Create one company-specific fiscal year with its manually reviewed monthly boundaries. */
financeRouter.post('/fiscal-calendar', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const userId = authenticatedFinanceUserId(req);
    const tenantId = req.user?.tenant_id ?? null;
    const { fiscal_year_name, start_date, end_date, periods } = req.body ?? {};
    const parseDate = (value: unknown, field: string) => {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ValidationError(`${field} harus diisi dengan tanggal yang valid.`);
      const parsed = new Date(`${value}T00:00:00.000Z`);
      if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new ValidationError(`${field} tidak valid.`);
      return parsed;
    };

    const name = String(fiscal_year_name ?? '').trim();
    if (!name) throw new ValidationError('Nama tahun buku wajib diisi.');
    const yearStart = parseDate(start_date, 'Tanggal mulai tahun buku');
    const yearEnd = parseDate(end_date, 'Tanggal akhir tahun buku');
    if (yearStart > yearEnd) throw new ValidationError('Tanggal akhir tahun buku harus setelah tanggal mulai.');
    if (!Array.isArray(periods) || periods.length !== 12) throw new ValidationError('Tahun buku harus memiliki tepat 12 periode bulanan.');

    const normalizedPeriods = periods.map((period: any, index: number) => ({
      period_number: index + 1,
      start_date: parseDate(period?.start_date, `Tanggal mulai periode ${index + 1}`),
      end_date: parseDate(period?.end_date, `Tanggal akhir periode ${index + 1}`),
    }));
    if (normalizedPeriods[0].start_date.getTime() !== yearStart.getTime() || normalizedPeriods[11].end_date.getTime() !== yearEnd.getTime()) {
      throw new ValidationError('Periode pertama dan terakhir harus mencakup seluruh rentang tahun buku.');
    }
    for (let index = 0; index < normalizedPeriods.length; index += 1) {
      const period = normalizedPeriods[index];
      if (period.start_date > period.end_date) throw new ValidationError(`Rentang tanggal periode ${index + 1} tidak valid.`);
      if (index > 0) {
        const previous = normalizedPeriods[index - 1];
        const expectedStart = new Date(previous.end_date.getTime() + 86_400_000);
        if (period.start_date.getTime() !== expectedStart.getTime()) throw new ValidationError(`Periode ${index + 1} harus dimulai tepat sehari setelah periode ${index}. Pastikan tidak ada tanggal yang terlewat atau bertumpuk.`);
      }
    }

    const overlap = await prisma.fin_fiscal_year.findFirst({
      where: { company_id: companyId, start_date: { lte: yearEnd }, end_date: { gte: yearStart } },
      select: { id: true, fiscal_year_name: true },
    });
    if (overlap) throw new ConflictError(`Rentang tahun buku bertumpuk dengan ${overlap.fiscal_year_name}.`);

    const company = await prisma.core_company.findFirst({ where: { id: companyId }, select: { tenant_id: true, fiscal_year_start: true } });
    const created = await prisma.$transaction(async (tx) => {
      const fiscalYear = await tx.fin_fiscal_year.create({
        data: {
          id: crypto.randomUUID(), tenant_id: tenantId ?? company?.tenant_id ?? null,
          company_id: companyId, created_by_id: userId, fiscal_year_name: name,
          start_date: yearStart, end_date: yearEnd, status: 'OPEN',
        },
      });
      const createdPeriods = await Promise.all(normalizedPeriods.map((period) => tx.fin_fiscal_period.create({
        data: {
          id: crypto.randomUUID(), tenant_id: tenantId ?? company?.tenant_id ?? null,
          company_id: companyId, created_by_id: userId, fiscal_year_id: fiscalYear.id,
          period_number: period.period_number, start_date: period.start_date,
          end_date: period.end_date, status: 'OPEN',
        },
      })));
      const legacyEntries = await tx.fin_journal_entry.findMany({
        where: { company_id: companyId, posting_date: { gte: yearStart, lte: yearEnd } },
        select: { id: true, posting_date: true },
      });
      for (const entry of legacyEntries) {
        if (!entry.posting_date) continue;
        const assignedPeriod = normalizedPeriods.find((period) => entry.posting_date! >= period.start_date && entry.posting_date! <= period.end_date);
        if (assignedPeriod) {
          await tx.fin_journal_entry.update({ where: { id: entry.id }, data: { fiscal_period_id: createdPeriods[assignedPeriod.period_number - 1].id } });
        }
      }
      if (company && !company.fiscal_year_start) {
        await tx.core_company.update({ where: { id: companyId }, data: { fiscal_year_start: yearStart } });
      }
      return { fiscalYear, periods: createdPeriods };
    });

    await AuditService.logDeltaEvent({
      entity: 'fin_fiscal_year', entityId: created.fiscalYear.id, action: 'CREATE_FISCAL_CALENDAR',
      before: {}, after: { fiscal_year_name: name, start_date: yearStart.toISOString(), end_date: yearEnd.toISOString(), period_boundaries: normalizedPeriods.map((period) => ({ start_date: period.start_date.toISOString(), end_date: period.end_date.toISOString() })) },
      userId, companyId, tenantId: tenantId ?? undefined,
      description: `Kalender fiskal ${name} dibuat dengan 12 batas periode yang ditentukan perusahaan.`,
    });
    sendSuccess(res, created, 201);
  } catch (err) { next(err); }
});

financeRouter.put('/fiscal-calendar/:fiscalYearId', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    const userId = authenticatedFinanceUserId(req);
    const tenantId = req.user?.tenant_id ?? null;
    const yearId = req.params.fiscalYearId;
    await ensureScopedRecord(prisma.fin_fiscal_year, yearId, companyId, 'Fiscal year');
    const { fiscal_year_name, start_date, end_date, periods } = req.body ?? {};
    const parseDate = (value: unknown, field: string) => {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ValidationError(`${field} harus diisi dengan tanggal yang valid.`);
      const parsed = new Date(`${value}T00:00:00.000Z`);
      if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new ValidationError(`${field} tidak valid.`);
      return parsed;
    };
    const name = String(fiscal_year_name ?? '').trim();
    if (!name) throw new ValidationError('Nama tahun buku wajib diisi.');
    const yearStart = parseDate(start_date, 'Tanggal mulai tahun buku');
    const yearEnd = parseDate(end_date, 'Tanggal akhir tahun buku');
    if (yearStart > yearEnd) throw new ValidationError('Tanggal akhir tahun buku harus setelah tanggal mulai.');
    if (!Array.isArray(periods) || periods.length !== 12) throw new ValidationError('Tahun buku harus memiliki tepat 12 periode bulanan.');
    const normalizedPeriods = periods.map((period: any, index: number) => ({
      period_number: index + 1,
      start_date: parseDate(period?.start_date, `Tanggal mulai periode ${index + 1}`),
      end_date: parseDate(period?.end_date, `Tanggal akhir periode ${index + 1}`),
    }));
    if (normalizedPeriods[0].start_date.getTime() !== yearStart.getTime() || normalizedPeriods[11].end_date.getTime() !== yearEnd.getTime()) {
      throw new ValidationError('Periode pertama dan terakhir harus mencakup seluruh rentang tahun buku.');
    }
    for (let index = 0; index < normalizedPeriods.length; index += 1) {
      const period = normalizedPeriods[index];
      if (period.start_date > period.end_date) throw new ValidationError(`Rentang tanggal periode ${index + 1} tidak valid.`);
      if (index > 0 && period.start_date.getTime() !== normalizedPeriods[index - 1].end_date.getTime() + 86_400_000) {
        throw new ValidationError(`Periode ${index + 1} harus dimulai tepat sehari setelah periode ${index}. Pastikan tidak ada tanggal yang terlewat atau bertumpuk.`);
      }
    }

    const existing = await prisma.fin_fiscal_year.findFirst({ where: { id: yearId, company_id: companyId } });
    if (!existing) throw new NotFoundError('Tahun buku tidak ditemukan.');
    if (existing.status !== 'OPEN') throw new ValidationError('Tahun buku hanya dapat diubah saat statusnya OPEN.');
    const existingPeriods = await prisma.fin_fiscal_period.findMany({ where: { fiscal_year_id: yearId, company_id: companyId }, orderBy: { period_number: 'asc' } });
    if (existingPeriods.length !== 12 || existingPeriods.some((period) => period.status !== 'OPEN')) {
      throw new ValidationError('Kalender hanya dapat diubah jika memiliki 12 periode dan seluruhnya masih OPEN.');
    }
    const overlap = await prisma.fin_fiscal_year.findFirst({
      where: { company_id: companyId, id: { not: yearId }, start_date: { lte: yearEnd }, end_date: { gte: yearStart } },
      select: { fiscal_year_name: true },
    });
    if (overlap) throw new ConflictError(`Rentang tahun buku bertumpuk dengan ${overlap.fiscal_year_name}.`);

    const result = await prisma.$transaction(async (tx) => {
      const fiscalYear = await tx.fin_fiscal_year.update({ where: { id: yearId }, data: { fiscal_year_name: name, start_date: yearStart, end_date: yearEnd } });
      const firstFiscalYear = await tx.fin_fiscal_year.findFirst({ where: { company_id: companyId }, orderBy: { start_date: 'asc' }, select: { id: true } });
      if (firstFiscalYear?.id === yearId) {
        await tx.core_company.update({ where: { id: companyId }, data: { fiscal_year_start: yearStart } });
      }
      const savedPeriods = await Promise.all(normalizedPeriods.map((period, index) => tx.fin_fiscal_period.update({
        where: { id: existingPeriods[index].id },
        data: { period_number: period.period_number, start_date: period.start_date, end_date: period.end_date },
      })));
      const journalDateRange = existing.start_date && existing.end_date
        ? [{ posting_date: { gte: existing.start_date, lte: existing.end_date } }]
        : [];
      const entries = await tx.fin_journal_entry.findMany({
        where: {
          company_id: companyId,
          OR: [
            { fiscal_period_id: { in: existingPeriods.map((period) => period.id) } },
            ...journalDateRange,
          ],
          posting_date: { not: null },
        },
        select: { id: true, posting_date: true },
      });
      for (const entry of entries) {
        const postingDate = entry.posting_date!;
        const assignedPeriod = normalizedPeriods.find((period) => postingDate >= period.start_date && postingDate <= period.end_date);
        if (!assignedPeriod) throw new ValidationError(`Jurnal ${entry.id} memiliki tanggal di luar kalender tahun buku baru. Sesuaikan tanggal jurnal sebelum mengubah kalender.`);
        await tx.fin_journal_entry.update({ where: { id: entry.id }, data: { fiscal_period_id: savedPeriods[assignedPeriod.period_number - 1].id } });
      }
      return { fiscalYear, periods: savedPeriods };
    });

    await AuditService.logDeltaEvent({
      entity: 'fin_fiscal_year', entityId: yearId, action: 'UPDATE_FISCAL_CALENDAR',
      before: {
        fiscal_year_name: existing.fiscal_year_name, start_date: existing.start_date, end_date: existing.end_date,
        period_boundaries: existingPeriods.map((period) => ({ start_date: period.start_date, end_date: period.end_date })),
      },
      after: {
        fiscal_year_name: name, start_date: yearStart.toISOString(), end_date: yearEnd.toISOString(),
        period_boundaries: normalizedPeriods.map((period) => ({ start_date: period.start_date, end_date: period.end_date })),
      },
      userId, companyId, tenantId: tenantId ?? undefined,
      description: `Kalender fiskal ${name} diperbarui; jurnal dipetakan ulang berdasarkan tanggal posting.`,
    });
    sendSuccess(res, result);
  } catch (err) { next(err); }
});

// Tutup buku bulanan
/**
 * POST `/fiscal-periods/:id/close` handler registered on this router.
 *
 * Authentication/authorization: inherits the global authenticated tenant, module entitlement, RBAC, idempotency, and audit pipeline plus middleware supplied in this call.
 * Request/response: consumes the parameters/body referenced by the callback, preserves its current status/payload contract, and forwards unexpected errors through `next` where provided.
 * Persistence and state changes are limited to the Prisma/service operations visible in this handler; financial terminal-state and SoD rules remain authoritative.
 */
financeRouter.post(
  '/fiscal-periods/:id/close',
  requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await ensureScopedRecord(prisma.fin_fiscal_period, req.params.id, activeCompanyId(req), 'Fiscal period');
      throw new ValidationError('Gunakan workflow period-closings: request, approve, lalu execute.');
    } catch (err) { next(err); }
  },
);

// Buka kembali periode bulanan (Finance Manager)
/**
 * POST `/fiscal-periods/:id/reopen` handler registered on this router.
 *
 * Authentication/authorization: inherits the global authenticated tenant, module entitlement, RBAC, idempotency, and audit pipeline plus middleware supplied in this call.
 * Request/response: consumes the parameters/body referenced by the callback, preserves its current status/payload contract, and forwards unexpected errors through `next` where provided.
 * Persistence and state changes are limited to the Prisma/service operations visible in this handler; financial terminal-state and SoD rules remain authoritative.
 */
financeRouter.post(
  '/fiscal-periods/:id/reopen',
  requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]),
  enforceSoD({
    getCreatorId: async (req) => {
      const period = await prisma.fin_fiscal_period.findFirst({
        where: { id: req.params.id, company_id: req.companyId },
      });
      return (period as any)?.closed_by_id ?? (period as any)?.created_by_id ?? null;
    },
    action: 'reopen_fiscal_period',
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = activeCompanyId(req);
      const updated = await PeriodClosingService.reopenFiscalPeriod(req.params.id, companyId, req.user!.id);
      sendSuccess(res, updated);
    } catch (err) { next(err); }
  },
);

// Tutup buku tahunan (Year-End Closing)
/**
 * POST `/fiscal-years/:id/year-end-closing` handler registered on this router.
 *
 * Authentication/authorization: inherits the global authenticated tenant, module entitlement, RBAC, idempotency, and audit pipeline plus middleware supplied in this call.
 * Request/response: consumes the parameters/body referenced by the callback, preserves its current status/payload contract, and forwards unexpected errors through `next` where provided.
 * Persistence and state changes are limited to the Prisma/service operations visible in this handler; financial terminal-state and SoD rules remain authoritative.
 */
financeRouter.post(
  '/fiscal-years/:id/year-end-closing',
  requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await ensureScopedRecord(prisma.fin_fiscal_year, req.params.id, activeCompanyId(req), 'Fiscal year');
      throw new ValidationError('Gunakan workflow period-closings: request, approve, lalu execute.');
    } catch (err) { next(err); }
  },
);

// Rollback tutup buku tahunan via Storno (Superadmin/Direktur only)
/**
 * POST `/fiscal-years/:id/reopen-year-end` handler registered on this router.
 *
 * Authentication/authorization: inherits the global authenticated tenant, module entitlement, RBAC, idempotency, and audit pipeline plus middleware supplied in this call.
 * Request/response: consumes the parameters/body referenced by the callback, preserves its current status/payload contract, and forwards unexpected errors through `next` where provided.
 * Persistence and state changes are limited to the Prisma/service operations visible in this handler; financial terminal-state and SoD rules remain authoritative.
 */
financeRouter.post(
  '/fiscal-years/:id/reopen-year-end',
  requireFinanceRole([RoleCode.FINANCE, RoleCode.COMPANY_ADMIN, RoleCode.DIRECTOR]),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = activeCompanyId(req);
      await ensureScopedRecord(prisma.fin_fiscal_year, req.params.id, companyId, 'Fiscal year');
      const { reason } = req.body;
      if (!reason || reason.trim().length < 10) {
        return sendError(res, 'Alasan pembukaan kembali wajib diisi minimal 10 karakter.', 400);
      }
      const result = await PeriodClosingService.reopenFiscalYear(
        req.params.id,
        reason,
        authenticatedFinanceUserId(req),
        companyId,
      );
      sendSuccess(res, result);
    } catch (err) { next(err); }
  },
);

// =============================================================================
// WIP CAPITALIZATION (Fase 3)
// =============================================================================

/**
 * POST route handler: `/projects/:id/capitalize-wip`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.post('/projects/:id/capitalize-wip',
  requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = activeCompanyId(req);
      await ensureScopedRecord(prisma.project_project, req.params.id, companyId, 'Project');
      const { amount, description } = req.body;
      if (!amount || Number(amount) <= 0) return sendError(res, 'amount wajib diisi dan harus lebih dari 0.', 400);
      const result = await FinanceService.capitalizeProjectWIP(
        req.params.id,
        Number(amount),
        description ?? '',
        authenticatedFinanceUserId(req),
        companyId,
      );
      sendSuccess(res, result);
    } catch (err) { next(err); }
  },
);

// =============================================================================
// NTPN — TAX PAYMENT REFERENCE (Fase 3)
// =============================================================================

/**
 * POST route handler: `/tax-transactions/:id/record-ntpn`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.post('/tax-transactions/:id/record-ntpn', requireFinanceRole([RoleCode.FINANCE]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    await ensureScopedRecord(prisma.fin_tax_transaction, req.params.id, companyId, 'Tax transaction');
    const { ntpn, payment_reference, paid_at } = req.body;
    if (!ntpn || !payment_reference || !paid_at) {
      return sendError(res, 'ntpn, payment_reference, dan paid_at wajib diisi.', 400);
    }
    const result = await FinanceService.recordNTPN(
      req.params.id, ntpn, payment_reference, new Date(paid_at), companyId,
    );
    sendSuccess(res, result);
  } catch (err) { next(err); }
});

// =============================================================================

financeRouter.post('/tax-transactions/:id/record-bupot', requireFinanceRole([RoleCode.FINANCE]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = activeCompanyId(req);
    await ensureScopedRecord(prisma.fin_tax_transaction, req.params.id, companyId, 'Tax transaction');
    const { bupot_number, bupot_date, tax_type, notes } = req.body;
    if (!bupot_number || !bupot_date) {
      return sendError(res, 'bupot_number dan bupot_date wajib diisi.', 400);
    }
    const result = await FinanceService.recordBupot(
      req.params.id, String(bupot_number).trim(), new Date(bupot_date), String(tax_type || 'PPh 23'), String(notes || ''), companyId,
    );
    sendSuccess(res, result);
  } catch (err) { next(err); }
});
// AUDIT TRAIL & EXECUTIVE REPORT (Fase 4)
// =============================================================================

/**
 * GET route handler: `/audit-trail`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.get('/audit-trail', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await AuditService.getAuditTrail({
      entity: req.query.entity as string | undefined,
      entityId: req.query.entity_id as string | undefined,
      userId: req.query.user_id as string | undefined,
      action: req.query.action as string | undefined,
      fromDate: parseFinanceDateQuery(req.query.from_date, 'Tanggal mulai audit'),
      toDate: parseFinanceDateQuery(req.query.to_date, 'Tanggal akhir audit', true),
      companyId: activeCompanyId(req),
      page: req.query.page ? Number(req.query.page) : 1,
      pageSize: Math.min(100, Math.max(1, req.query.page_size ? Number(req.query.page_size) || 50 : 50)),
    });
    sendSuccess(res, result);
  } catch (err) { next(err); }
});

/**
 * GET route handler: `/executive-audit-report`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.get('/executive-audit-report', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const year = req.query.year ? Number(req.query.year) : undefined;
    const startDate = parseFinanceDateQuery(req.query.start_date, 'Tanggal mulai laporan');
    const endDate = parseFinanceDateQuery(req.query.end_date, 'Tanggal akhir laporan', true);
    if (startDate && endDate && startDate > endDate) throw new ValidationError('Tanggal mulai laporan harus sebelum tanggal akhir.');
    const result = await FinanceService.getExecutiveAuditReport(activeCompanyId(req), year, startDate, endDate);
    sendSuccess(res, result);
  } catch (err) { next(err); }
});

// Import Statement CSV (KlikBCA / Mandiri / Standar)
/**
 * POST route handler: `/bank-accounts/:id/import-csv`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
financeRouter.post('/bank-accounts/:id/import-csv', requireFinanceRole([RoleCode.FINANCE]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { csv_content } = req.body;
    if (!csv_content || typeof csv_content !== 'string') {
      return sendError(res, 'csv_content (isi file CSV) wajib dikirimkan sebagai text string.', 400);
    }
    if (Buffer.byteLength(csv_content, 'utf8') > 5 * 1024 * 1024) {
      throw new ValidationError('Ukuran CSV maksimal 5 MB per import.');
    }
    const result = await FinanceService.importBankStatementCSV({
      bankAccountId: req.params.id,
      csvContent: csv_content,
      companyId: activeCompanyId(req),
      userId: req.user?.id,
    });
    sendSuccess(res, result);
  } catch (err) { next(err); }
});

// =============================================================================
// CRUD VIEWSETS (Generic)
// =============================================================================

financeRouter.use('/accounts', createCrudRouter({ modelName: 'fin_account', searchFields: ['account_code', 'account_name'] }));
financeRouter.use('/journals', createCrudRouter({ modelName: 'fin_journal', searchFields: ['journal_code', 'journal_name'] }));
financeRouter.use('/journal-entries', createCrudRouter({
  modelName: 'fin_journal_entry', searchFields: ['entry_number', 'description'],
  beforeCreate: async (req, data) => {
    await assertFinancialDateOpen(req, data.posting_date);
    if (data.posting_date) {
      const period = await prisma.fin_fiscal_period.findFirst({ where: { company_id: activeCompanyId(req), start_date: { lte: new Date(data.posting_date) }, end_date: { gte: new Date(data.posting_date) } }, select: { id: true } });
      if (period) data.fiscal_period_id = period.id;
    }
    return data;
  },
  beforeUpdate: async (req, data, existing) => {
    await assertFinancialDateOpen(req, existing.posting_date);
    const postingDate = data.posting_date ?? existing.posting_date;
    await assertFinancialDateOpen(req, postingDate);
    if (postingDate) {
      const period = await prisma.fin_fiscal_period.findFirst({ where: { company_id: activeCompanyId(req), start_date: { lte: new Date(postingDate) }, end_date: { gte: new Date(postingDate) } }, select: { id: true } });
      if (period) data.fiscal_period_id = period.id;
    }
    return data;
  },
  beforeDelete: async (req, existing) => { await assertFinancialDateOpen(req, existing.posting_date); },
}));
financeRouter.use('/journal-lines', createCrudRouter({
  modelName: 'fin_journal_line',
  beforeCreate: async (req, data) => { await assertJournalEntryOpen(req, data.journal_entry_id); return data; },
  beforeUpdate: async (req, data, existing) => { await assertJournalEntryOpen(req, existing.journal_entry_id); await assertJournalEntryOpen(req, data.journal_entry_id); return data; },
  beforeDelete: async (req, existing) => { await assertJournalEntryOpen(req, existing.journal_entry_id); },
}));
financeRouter.use('/fiscal-years', createCrudRouter({ modelName: 'fin_fiscal_year' }));
financeRouter.use('/fiscal-periods', createCrudRouter({ modelName: 'fin_fiscal_period' }));
financeRouter.use('/billing-documents', createCrudRouter({
  modelName: 'fin_billing_document', searchFields: ['invoice_number', 'billing_type'],
  beforeCreate: async (req, data) => {
    await assertFinancialDateOpen(req, data.posting_date ?? data.invoice_date);
    return { ...data, status: 'DRAFT', payment_status: 'UNPAID', paid_amount: 0, outstanding_amount: Number(data.total_amount ?? 0), rejection_reason: '' };
  },
  beforeUpdate: async (req, data, existing) => { await assertFinancialDateOpen(req, existing.posting_date ?? existing.invoice_date); await assertFinancialDateOpen(req, data.posting_date ?? data.invoice_date); return data; },
  beforeDelete: async (req, existing) => { await assertFinancialDateOpen(req, existing.posting_date ?? existing.invoice_date); },
}));
financeRouter.use('/billing-document-lines', createCrudRouter({
  modelName: 'fin_billing_document_line', searchFields: ['description'],
  beforeCreate: async (req, data) => { await assertBillingDocumentOpen(req, data.billing_document_id); return data; },
  beforeUpdate: async (req, data, existing) => { await assertBillingDocumentOpen(req, existing.billing_document_id); await assertBillingDocumentOpen(req, data.billing_document_id); return data; },
  beforeDelete: async (req, existing) => { await assertBillingDocumentOpen(req, existing.billing_document_id); },
}));
financeRouter.use('/billing-proposals', createCrudRouter({
  modelName: 'fin_billing_proposal',
  searchFields: ['description'],
  beforeCreate: async (req, data) => {
    const companyId = activeCompanyId(req);
    const userId = authenticatedFinanceUserId(req);
    const projectId = String(data.project_id ?? data.project ?? '').trim();

    if (!projectId) {
      throw new ValidationError('Project wajib dipilih untuk membuat proposal tagihan.');
    }

    const { project, party } = await CustomerPartyService.ensureForProject(prisma, {
      projectId,
      companyId,
      userId,
    });

    const subtotal = Number(data.subtotal ?? 0);
    const taxRate = Number(data.tax_rate ?? 0);
    const taxAmount = Number(data.tax_amount ?? 0);
    const totalAmount = Number(data.total_amount ?? subtotal + taxAmount);

    if (!Number.isFinite(subtotal) || subtotal <= 0) {
      throw new ValidationError('Nilai termin harus lebih dari 0.');
    }

    if (!Number.isFinite(taxRate) || taxRate < 0) {
      throw new ValidationError('Tarif pajak tidak valid.');
    }

    if (!Number.isFinite(taxAmount) || taxAmount < 0) {
      throw new ValidationError('Nilai pajak tidak valid.');
    }

    if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
      throw new ValidationError('Total tagihan tidak valid.');
    }

    data.project_id = project.id;
    data.customer_id = party.id;
    data.requested_by_id = userId;
    data.status = 'DRAFT';

    delete data.project;
    delete data.customer;
    delete data.customer_party_id;

    return data;
  },
}));
financeRouter.use('/payments', createCrudRouter({
  modelName: 'fin_payment', searchFields: ['reference_number'],
  beforeCreate: async (req, data) => { await assertFinancialDateOpen(req, data.payment_date); return { ...data, status: 'DRAFT' }; },
  beforeUpdate: async (req, data, existing) => {
    await assertFinancialDateOpen(req, existing.payment_date);
    if (data.payment_date !== undefined && data.payment_date !== null && data.payment_date !== '') {
      const parsedDate = data.payment_date instanceof Date ? data.payment_date : new Date(String(data.payment_date));
      if (Number.isNaN(parsedDate.getTime())) {
        throw new ValidationError('Tanggal terima dana wajib diisi dengan tanggal yang valid.');
      }
      await assertFinancialDateOpen(req, parsedDate);
      data.payment_date = parsedDate;
    }
    if (data.amount !== undefined && data.amount !== null && data.amount !== '') {
      const amount = Number(data.amount);
      if (!Number.isFinite(amount) || amount < 1000) {
        throw new ValidationError('Nominal uang masuk wajib diisi, minimal Rp 1.000.');
      }
      data.amount = amount;
    }
    return data;
  },
  beforeDelete: async (req, existing) => { await assertFinancialDateOpen(req, existing.payment_date); },
}));
financeRouter.use('/customer-receipts', createCrudRouter({
  modelName: 'fin_payment',
  searchFields: ['reference_number'],
  accessWhere: () => ({ payment_type: 'CUSTOMER_RECEIPT' }),
  beforeUpdate: async (req, data, existing) => {
    await assertFinancialDateOpen(req, existing.payment_date);
    if (data.payment_date !== undefined && data.payment_date !== null && data.payment_date !== '') {
      const parsedDate = data.payment_date instanceof Date ? data.payment_date : new Date(String(data.payment_date));
      if (Number.isNaN(parsedDate.getTime())) {
        throw new ValidationError('Tanggal terima dana wajib diisi dengan tanggal yang valid.');
      }
      await assertFinancialDateOpen(req, parsedDate);
      data.payment_date = parsedDate;
    }
    if (data.amount !== undefined && data.amount !== null && data.amount !== '') {
      const amount = Number(data.amount);
      if (!Number.isFinite(amount) || amount < 1000) {
        throw new ValidationError('Nominal uang masuk wajib diisi, minimal Rp 1.000.');
      }
      data.amount = amount;
    }
    return data;
  },
  beforeDelete: async (req, existing) => {
    await assertFinancialDateOpen(req, existing.payment_date);
    if (existing.status === 'POSTED') {
      throw new ConflictError('Penerimaan yang sudah dibukukan (POSTED) tidak dapat dihapus. Gunakan prosedur Storno/Reversal jurnal.');
    }
    await prisma.fin_payment_allocation.deleteMany({ where: { payment_id: existing.id } });
  },
  beforeCreate: async (req, data) => {
    await assertFinancialDateOpen(req, data.payment_date);
    const receipt = validateCustomerReceipt(data);
    const bank = await prisma.fin_bank_account.findFirst({
      where: { id: receipt.bank_account_id, company_id: activeCompanyId(req), tenant_id: req.user?.tenant_id, status: 'ACTIVE' },
      select: { id: true, account_name: true, bank_name: true, account_number: true },
    });
    if (!bank) throw new ValidationError('Rekening penerima tidak tersedia atau tidak aktif pada company ini.', {
      bank_account: 'Pilih rekening kas / bank yang aktif pada company Anda.',
    });
    return { ...receipt, allocation_plan: { ...receipt.allocation_plan, bank_account: bank.account_name || bank.bank_name || bank.account_number } };
  },
}));
financeRouter.use('/vendor-payments', createCrudRouter({
  modelName: 'fin_payment', searchFields: ['reference_number'],
  beforeCreate: async (req, data) => { await assertFinancialDateOpen(req, data.payment_date); return { ...data, status: 'DRAFT' }; },
  beforeUpdate: async (req, data, existing) => {
    await assertFinancialDateOpen(req, existing.payment_date);
    if (data.payment_date !== undefined && data.payment_date !== null && data.payment_date !== '') {
      const parsedDate = data.payment_date instanceof Date ? data.payment_date : new Date(String(data.payment_date));
      if (Number.isNaN(parsedDate.getTime())) {
        throw new ValidationError('Tanggal terima dana wajib diisi dengan tanggal yang valid.');
      }
      await assertFinancialDateOpen(req, parsedDate);
      data.payment_date = parsedDate;
    }
    if (data.amount !== undefined && data.amount !== null && data.amount !== '') {
      const amount = Number(data.amount);
      if (!Number.isFinite(amount) || amount < 1000) {
        throw new ValidationError('Nominal uang masuk wajib diisi, minimal Rp 1.000.');
      }
      data.amount = amount;
    }
    return data;
  },
  beforeDelete: async (req, existing) => { await assertFinancialDateOpen(req, existing.payment_date); },
}));
async function assertAllocationDraft(req: Request, data: any, existing?: any) {
  for (const id of new Set([existing?.payment_id, data?.payment_id].filter(Boolean))) {
    const payment = await prisma.fin_payment.findFirst({ where: { id, company_id: activeCompanyId(req) } });
    if (!payment) throw new ValidationError('Payment alokasi tidak ditemukan pada company ini.');
    await assertFinancialDateOpen(req, payment.payment_date);
    if (payment.status !== 'DRAFT') throw new ConflictError('Alokasi payment yang sudah diajukan tidak dapat diubah atau dihapus.');
  }
  return data;
}
const allocationCrud = () => createCrudRouter({
  modelName: 'fin_payment_allocation', beforeCreate: assertAllocationDraft, beforeUpdate: assertAllocationDraft,
  beforeDelete: async (req, existing) => { await assertAllocationDraft(req, {}, existing); },
});
financeRouter.use('/payment-lines', allocationCrud());
financeRouter.post('/bank-accounts/opening', requireFinanceRole([RoleCode.FINANCE]), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await FinanceService.createBankAccountWithOpeningBalance({
      companyId: activeCompanyId(req), tenantId: req.tenantId ?? null, userId: authenticatedFinanceUserId(req),
      bankName: req.body.bank_name, accountNumber: req.body.account_number, accountName: req.body.account_name,
      openingAmount: Number(req.body.opening_amount ?? 0), openingDate: req.body.opening_date || new Date().toISOString(),
      offsetAccountId: req.body.offset_account_id,
    });
    sendSuccess(res, result, 201);
  } catch (err) { next(err); }
});
financeRouter.use('/bank-accounts', createCrudRouter({
  modelName: 'fin_bank_account',
  searchFields: ['account_number', 'bank_name'],
  beforeCreate: async (req, data) => {
    let ledgerAccountId = data.ledger_account_id;
    if (!ledgerAccountId) {
      const defaultAccount = await prisma.fin_account.findFirst({
        where: {
          company_id: activeCompanyId(req),
          status: 'ACTIVE',
          account_code: { in: ['1101', '1120', '1110'] },
        },
        orderBy: { account_code: 'asc' },
      });
      if (defaultAccount) ledgerAccountId = defaultAccount.id;
    }
    return { ...data, ledger_account_id: ledgerAccountId };
  },
}));
financeRouter.use('/bank-statements', createCrudRouter({
  modelName: 'fin_bank_statement',
  beforeCreate: async (req, data) => { await assertFinancialDateOpen(req, data.statement_date); return data; },
  beforeUpdate: async (req, data, existing) => { await assertFinancialDateOpen(req, existing.statement_date); await assertFinancialDateOpen(req, data.statement_date); return data; },
  beforeDelete: async (req, existing) => { await assertFinancialDateOpen(req, existing.statement_date); },
}));
financeRouter.use('/bank-statement-lines', createCrudRouter({
  modelName: 'fin_bank_statement_line',
  beforeCreate: async (req, data) => { await assertFinancialDateOpen(req, data.transaction_date); return data; },
  beforeUpdate: async (req, data, existing) => { await assertFinancialDateOpen(req, existing.transaction_date); await assertFinancialDateOpen(req, data.transaction_date); return data; },
  beforeDelete: async (req, existing) => { await assertFinancialDateOpen(req, existing.transaction_date); },
}));
financeRouter.use('/bank-reconciliations', createCrudRouter({
  modelName: 'fin_bank_reconciliation',
  beforeCreate: async (req, data) => { await assertBankStatementLineOpen(req, data.bank_statement_line_id); return data; },
  beforeUpdate: async (req, data, existing) => { await assertBankStatementLineOpen(req, existing.bank_statement_line_id); await assertBankStatementLineOpen(req, data.bank_statement_line_id); return data; },
  beforeDelete: async (req, existing) => { await assertBankStatementLineOpen(req, existing.bank_statement_line_id); },
}));
financeRouter.use('/tax-transactions', createCrudRouter({ modelName: 'fin_tax_transaction' }));
financeRouter.get('/budgeting/options', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try { sendSuccess(res, await BudgetingService.getOptions(activeCompanyId(req))); } catch (err) { next(err); }
});
financeRouter.get('/budgeting/dashboard', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try {
    const fiscalYearId = typeof req.query.fiscal_year_id === 'string' ? req.query.fiscal_year_id : undefined;
    sendSuccess(res, await BudgetingService.getDashboard(activeCompanyId(req), fiscalYearId));
  } catch (err) { next(err); }
});
financeRouter.get('/budgeting/workflow', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try { sendSuccess(res, await BudgetingService.getWorkflowQueue(activeCompanyId(req))); } catch (err) { next(err); }
});
financeRouter.get('/budgeting/reservations', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try { sendSuccess(res, await BudgetingService.getReservations(activeCompanyId(req))); } catch (err) { next(err); }
});
financeRouter.get('/budgeting/ledger', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try {
    const allocationId = typeof req.query.allocation_id === 'string' ? req.query.allocation_id : undefined;
    sendSuccess(res, await BudgetingService.getLedger(activeCompanyId(req), allocationId));
  } catch (err) { next(err); }
});
financeRouter.get('/budgets', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try { sendSuccess(res, await BudgetingService.listPlans(activeCompanyId(req))); } catch (err) { next(err); }
});
financeRouter.get('/budget-lines', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try { sendSuccess(res, await BudgetingService.getAllocations(activeCompanyId(req))); } catch (err) { next(err); }
});
financeRouter.post('/budgets', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try { sendSuccess(res, await BudgetingService.createPlan(activeCompanyId(req), req.tenantId ?? null, authenticatedFinanceUserId(req), req.body), 201); } catch (err) { next(err); }
});
financeRouter.put('/budgets/:id', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try { sendSuccess(res, await BudgetingService.updatePlan(activeCompanyId(req), req.tenantId ?? null, authenticatedFinanceUserId(req), req.params.id, req.body)); } catch (err) { next(err); }
});
financeRouter.delete('/budgets/:id', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try { sendSuccess(res, await BudgetingService.deleteDraftPlan(activeCompanyId(req), req.params.id)); } catch (err) { next(err); }
});
financeRouter.post('/budgets/:id/submit', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try { sendSuccess(res, await BudgetingService.submitPlan(activeCompanyId(req), req.params.id, authenticatedFinanceUserId(req))); } catch (err) { next(err); }
});
financeRouter.post('/budgets/:id/approve', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try { sendSuccess(res, await BudgetingService.approvePlan(activeCompanyId(req), req.params.id, authenticatedFinanceUserId(req), hasLevel1FinanceBypass(req.user))); } catch (err) { next(err); }
});
financeRouter.post('/budgets/:id/reject', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    await ensureScopedRecord(prisma.fin_budget, req.params.id, companyId, 'Budget plan');
    sendSuccess(res, await BudgetingService.rejectPlan(companyId, req.params.id, authenticatedFinanceUserId(req), req.body?.reason, hasLevel1FinanceBypass(req.user)));
  } catch (err) { next(err); }
});
financeRouter.post('/budgets/:id/close', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    await ensureScopedRecord(prisma.fin_budget, req.params.id, companyId, 'Budget plan');
    sendSuccess(res, await BudgetingService.closePlan(companyId, req.params.id, authenticatedFinanceUserId(req), req.body?.reason, hasLevel1FinanceBypass(req.user)));
  } catch (err) { next(err); }
});
financeRouter.post('/budget-reservations', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try { sendSuccess(res, await BudgetingService.createReservation(activeCompanyId(req), req.tenantId ?? null, authenticatedFinanceUserId(req), req.body), 201); } catch (err) { next(err); }
});
financeRouter.post('/budget-reservations/:id/approve', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try { sendSuccess(res, await BudgetingService.approveReservation(activeCompanyId(req), req.params.id, authenticatedFinanceUserId(req), hasLevel1FinanceBypass(req.user))); } catch (err) { next(err); }
});
financeRouter.post('/budget-reservations/:id/reject', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    await ensureScopedRecord(prisma.fin_budget_reservation, req.params.id, companyId, 'Budget reservation');
    sendSuccess(res, await BudgetingService.rejectReservation(companyId, req.params.id, authenticatedFinanceUserId(req), req.body?.reason, hasLevel1FinanceBypass(req.user)));
  } catch (err) { next(err); }
});
financeRouter.post('/budget-reservations/:id/release', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    await ensureScopedRecord(prisma.fin_budget_reservation, req.params.id, companyId, 'Budget reservation');
    sendSuccess(res, await BudgetingService.releaseReservation(companyId, req.params.id, authenticatedFinanceUserId(req), req.body));
  } catch (err) { next(err); }
});
financeRouter.post('/budget-reservations/:id/recognize', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try { sendSuccess(res, await BudgetingService.releaseReservation(activeCompanyId(req), req.params.id, authenticatedFinanceUserId(req), req.body, true)); } catch (err) { next(err); }
});
financeRouter.post('/budget-revisions', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try { sendSuccess(res, await BudgetingService.requestRevision(activeCompanyId(req), authenticatedFinanceUserId(req), req.body), 201); } catch (err) { next(err); }
});
financeRouter.post('/budget-revisions/:id/approve', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try { sendSuccess(res, await BudgetingService.approveRevision(activeCompanyId(req), req.params.id, authenticatedFinanceUserId(req), hasLevel1FinanceBypass(req.user))); } catch (err) { next(err); }
});
financeRouter.post('/budget-revisions/:id/reject', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    await ensureScopedRecord(prisma.fin_budget_revision, req.params.id, companyId, 'Budget revision');
    sendSuccess(res, await BudgetingService.rejectRevision(companyId, req.params.id, authenticatedFinanceUserId(req), req.body?.reason, hasLevel1FinanceBypass(req.user)));
  } catch (err) { next(err); }
});
financeRouter.post('/budget-transfers', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try { sendSuccess(res, await BudgetingService.requestTransfer(activeCompanyId(req), authenticatedFinanceUserId(req), req.body), 201); } catch (err) { next(err); }
});
financeRouter.post('/budget-transfers/:id/approve', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try { sendSuccess(res, await BudgetingService.approveTransfer(activeCompanyId(req), req.params.id, authenticatedFinanceUserId(req), hasLevel1FinanceBypass(req.user))); } catch (err) { next(err); }
});
financeRouter.post('/budget-transfers/:id/reject', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    await ensureScopedRecord(prisma.fin_budget_transfer, req.params.id, companyId, 'Budget transfer');
    sendSuccess(res, await BudgetingService.rejectTransfer(companyId, req.params.id, authenticatedFinanceUserId(req), req.body?.reason, hasLevel1FinanceBypass(req.user)));
  } catch (err) { next(err); }
});
financeRouter.use('/project-cost-entries', createCrudRouter({
  modelName: 'fin_project_cost_entry', searchFields: ['description'],
  beforeCreate: async (req, data) => { await assertFinancialDateOpen(req, data.transaction_date); return { ...data, status: 'DRAFT' }; },
  beforeUpdate: async (req, data, existing) => { await assertFinancialDateOpen(req, existing.transaction_date); await assertFinancialDateOpen(req, data.transaction_date); return data; },
  beforeDelete: async (req, existing) => { await assertFinancialDateOpen(req, existing.transaction_date); },
}));
financeRouter.use('/project-fundings', createCrudRouter({ modelName: 'fin_project_funding', searchFields: ['description'], beforeCreate: (_req, data) => ({ ...data, status: 'DRAFT' }) }));
financeRouter.use('/credit-facilities', createCrudRouter({ modelName: 'fin_credit_facility' }));
financeRouter.use('/recurring-payment-rules', createCrudRouter({ modelName: 'fin_recurring_payment_rule' }));
financeRouter.use('/overhead-rules', createCrudRouter({ modelName: 'fin_overhead_rule' }));

// =============================================================================
// INVENTORY-TO-FINANCE GL BRIDGE & DDMRP CASH FLOW INTELLIGENCE
// =============================================================================
financeRouter.post('/inventory-bridge/sync', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    const userId = authenticatedFinanceUserId(req);
    const result = await InventoryGlBridgeService.syncCompanyOutboxToGl(
      companyId,
      userId,
      Number(req.body?.limit ?? 50),
    );
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/inventory-bridge/status', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    const status = await InventoryGlBridgeService.getBridgeStatus(companyId);
    sendSuccess(res, status);
  } catch (err) {
    next(err);
  }
});

financeRouter.post('/inventory-bridge/retry/:eventId', requireFinanceRole([RoleCode.FINANCE]), async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    const userId = authenticatedFinanceUserId(req);
    const result = await InventoryGlBridgeService.retryOutboxEvent(req.params.eventId, companyId, userId);
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
});

financeRouter.get('/cashflow/inventory-forecast', requireFinanceRole([RoleCode.FINANCE, RoleCode.DIRECTOR]), async (req, res, next) => {
  try {
    const companyId = activeCompanyId(req);
    const forecast = await getInventoryCashflowIntelligence(companyId);
    sendSuccess(res, forecast);
  } catch (err) {
    next(err);
  }
});
