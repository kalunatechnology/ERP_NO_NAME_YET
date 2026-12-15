/**
 * File: backend-express/src/modules/manufacturing/manufacturing.routes.ts
 *
 * Purpose: Implements Express API routing responsibilities for the manufacturing domain.
 * Responsibility: Defines the executable contracts in this file and connects them to their callers without owning unrelated domain behavior.
 * Integration: Used through static imports, Express/Next framework discovery, or an explicit npm/script entry point as applicable.
 * Dependencies and side effects: See each documented function; database, browser storage, network, and response mutations are called out where present.
 */
import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../../config/database';
import { createCrudRouter } from '../../utils/crud-factory';
import { ForbiddenError, NotFoundError, ValidationError } from '../../utils/errors';
import { issueProductionMaterials } from './material-issue.service';
import { requireModulePermission } from '../../middlewares/rbac.middleware';
import { isCompanyModuleEnabled } from '../../utils/module-entitlement';

export const manufacturingRouter = Router();

manufacturingRouter.use((req: Request, res: Response, next: NextFunction) => {
  const method = req.method.toUpperCase();
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return next();
  if (method === 'DELETE') return requireModulePermission('MANUFACTURING', 'delete')(req, res, next);
  return requireModulePermission('MANUFACTURING', 'write')(req, res, next);
});

function companyId(req: Request): string {
  if (!req.companyId) throw new ForbiddenError('Pilih company sebelum mengakses manufacturing.');
  return req.companyId;
}

// Custom actions on production orders
/**
 * POST route handler: `/production-orders/:id/release`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `mfg_production_order` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
manufacturingRouter.post('/production-orders/:id/release', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const record = await prisma.mfg_production_order.findFirst({ where: { id: req.params.id, company_id: companyId(req) }, select: { id: true } });
    if (!record) throw new NotFoundError('ProductionOrder');
    const updated = await prisma.mfg_production_order.update({
      where: { id: record.id },
      data: { status: 'RELEASED' },
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/production-orders/:id/issue-materials`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `mfg_production_order` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
manufacturingRouter.post('/production-orders/:id/issue-materials', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const cid = companyId(req);
    const inventoryEnabled = await isCompanyModuleEnabled(cid, 'INVENTORY');
    if (!inventoryEnabled) {
      const record = await prisma.mfg_production_order.findFirst({ where: { id: req.params.id, company_id: cid }, select: { id: true } });
      if (!record) throw new NotFoundError('ProductionOrder');
      const updated = await prisma.mfg_production_order.update({
        where: { id: record.id },
        data: { material_status: 'ISSUED' },
      });
      res.json({ ...updated, inventory_skipped: true });
      return;
    }
    const updated = await issueProductionMaterials(req.params.id, cid, req.user!.id);
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/work-orders/:id/start`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `mfg_work_order` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
manufacturingRouter.post('/work-orders/:id/start', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const record = await prisma.mfg_work_order.findFirst({ where: { id: req.params.id, company_id: companyId(req) }, select: { id: true } });
    if (!record) throw new NotFoundError('WorkOrder');
    const updated = await prisma.mfg_work_order.update({
      where: { id: record.id },
      data: { status: 'IN_PROGRESS', actual_start_at: new Date() },
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/work-orders/:id/complete`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `mfg_work_order` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
manufacturingRouter.post('/work-orders/:id/complete', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const record = await prisma.mfg_work_order.findFirst({ where: { id: req.params.id, company_id: companyId(req) } });
    if (!record) throw new NotFoundError('WorkOrder');
    if (record.status !== 'IN_PROGRESS') throw new ValidationError('Work order harus IN_PROGRESS.');
    const qualityEnabled = await isCompanyModuleEnabled(companyId(req), 'QUALITY');
    if (qualityEnabled) {
      const inspections = await prisma.qa_inspection.findMany({ where: { company_id: companyId(req), work_order_id: record.id } });
      if (!inspections.length || inspections.some(i => i.status !== 'COMPLETED' || i.result !== 'PASS')) throw new ValidationError('Work order memerlukan inspeksi lengkap yang lolos.');
    }
    if (record.completed_quantity == null || record.planned_quantity == null || !record.completed_quantity.plus(record.rejected_quantity ?? 0).equals(record.planned_quantity)) throw new ValidationError('Kuantitas hasil work order tidak sesuai rencana.');
    const updated = await prisma.mfg_work_order.update({
      where: { id: record.id },
      data: { status: 'COMPLETED', actual_end_at: new Date() },
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

// REST ViewSets
manufacturingRouter.use('/boms', createCrudRouter({ modelName: 'mfg_bom', searchFields: ['bom_name', 'bom_code'] }));
manufacturingRouter.use('/bom-versions', createCrudRouter({ modelName: 'mfg_bom_version' }));
manufacturingRouter.use('/bom-lines', createCrudRouter({ modelName: 'mfg_bom_line', searchFields: ['description'] }));
manufacturingRouter.use('/routings', createCrudRouter({ modelName: 'mfg_routing', searchFields: ['routing_name', 'routing_code'] }));
manufacturingRouter.use('/routing-operations', createCrudRouter({ modelName: 'mfg_routing_operation' }));
manufacturingRouter.use('/production-orders', createCrudRouter({
  modelName: 'mfg_production_order',
  searchFields: ['order_number'],
  beforeCreate: (_req, data) => {
    const { status: _s, material_status: _ms, ...rest } = data;
    return { ...rest, status: 'DRAFT' };
  },
  beforeUpdate: (_req, data, existing) => {
    const currentStatus = String(existing?.status || '').toUpperCase();
    if (['RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'CANCELLED'].includes(currentStatus)) {
      throw new ValidationError(`Production order berstatus ${currentStatus} tidak dapat diubah melalui CRUD generik.`);
    }
    const { status: _s, material_status: _ms, ...rest } = data;
    return rest;
  },
  beforeDelete: (_req, existing) => {
    const currentStatus = String(existing?.status || '').toUpperCase();
    if (currentStatus !== 'DRAFT') {
      throw new ValidationError(`Production order berstatus ${currentStatus} tidak dapat dihapus.`);
    }
  },
}));
manufacturingRouter.use('/production-materials', createCrudRouter({ modelName: 'mfg_production_material',
  beforeUpdate: async (_req, data, existing) => {
    const order = existing.production_order_id
      ? await prisma.mfg_production_order.findFirst({ where: { id: existing.production_order_id, company_id: existing.company_id } })
      : null;
    if (order?.material_status === 'ISSUED' && ['product_id', 'required_quantity', 'issued_quantity', 'actual_cost'].some(field => field in data)) throw new ValidationError('Material yang sudah di-issue tidak dapat diubah melalui CRUD.');
    return data;
  },
  beforeDelete: async (_req, existing) => {
    const order = existing.production_order_id
      ? await prisma.mfg_production_order.findFirst({ where: { id: existing.production_order_id, company_id: existing.company_id } })
      : null;
    if (order?.material_status === 'ISSUED') throw new ValidationError('Material yang sudah di-issue tidak dapat dihapus.');
  },
}));
manufacturingRouter.use('/work-orders', createCrudRouter({
  modelName: 'mfg_work_order',
  searchFields: ['work_order_number'],
  beforeCreate: (_req, data) => {
    const { status: _s, actual_start_at: _sa, actual_end_at: _ea, ...rest } = data;
    return { ...rest, status: 'DRAFT' };
  },
  beforeUpdate: (_req, data, existing) => {
    const currentStatus = String(existing?.status || '').toUpperCase();
    if (['IN_PROGRESS', 'COMPLETED', 'CLOSED', 'CANCELLED'].includes(currentStatus)) {
      throw new ValidationError(`Work order berstatus ${currentStatus} tidak dapat diubah melalui CRUD generik.`);
    }
    const { status: _s, actual_start_at: _sa, actual_end_at: _ea, ...rest } = data;
    return rest;
  },
  beforeDelete: (_req, existing) => {
    const currentStatus = String(existing?.status || '').toUpperCase();
    if (['IN_PROGRESS', 'COMPLETED', 'CLOSED'].includes(currentStatus)) {
      throw new ValidationError(`Work order berstatus ${currentStatus} tidak dapat dihapus.`);
    }
  },
}));
manufacturingRouter.use('/labor-logs', createCrudRouter({ modelName: 'mfg_labor_log' }));
manufacturingRouter.use('/machine-logs', createCrudRouter({ modelName: 'mfg_machine_log' }));
manufacturingRouter.use('/production-outputs', createCrudRouter({ modelName: 'mfg_production_output' }));
manufacturingRouter.use('/scraps', createCrudRouter({ modelName: 'mfg_scrap' }));
manufacturingRouter.use('/cost-ledger-entries', createCrudRouter({ modelName: 'mfg_cost_ledger_entry', readOnly: true }));
