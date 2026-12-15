/**
 * File: backend-express/src/modules/inventory/inventory.routes.ts
 *
 * Purpose: Implements Express API routing responsibilities for the inventory domain.
 * Responsibility: Defines the executable contracts in this file and connects them to their callers without owning unrelated domain behavior.
 * Integration: Used through static imports, Express/Next framework discovery, or an explicit npm/script entry point as applicable.
 * Dependencies and side effects: See each documented function; database, browser storage, network, and response mutations are called out where present.
 */
import { Router, Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import prisma from '../../config/database';
import { createCrudRouter } from '../../utils/crud-factory';
import { ForbiddenError, NotFoundError, ValidationError } from '../../utils/errors';
import { requireModulePermission, requireModuleTier } from '../../middlewares/rbac.middleware';
import { enforceSoD } from '../../middleware/sod.middleware';
import { postStockMove, reverseStockMove } from './stock-posting.service';
import { getInventoryOverviewAndBalances } from './stock-query.service';
import { verifyInventoryReconciliation } from './inventory-reconciliation.service';
import {
  allocateStockReservation,
  createStockReservation,
  fulfillStockReservation,
  releaseStockReservation,
} from './reservation.service';
import {
  approveTransferOrder,
  createTransferOrder,
  dispatchTransferOrder,
  receiveTransferOrder,
  resolveTransferDiscrepancy,
} from './transfer.service';
import { approveStockCount } from './stock-opname.service';
import { assignAssetCustodian, capitalizeAssetIdempotent } from './asset-bridge.service';
import { ensureAllVirtualLocations, VIRTUAL_COUNTERPART_PURPOSE } from './virtual-location.service';
import {
  approveIntercompanySto,
  createIntercompanySto,
  dispatchIntercompanySto,
  receiveIntercompanySto,
} from './intercompany-sto.service';
import { listCompanyExtensions, setCompanyExtension } from './extensions/extension-registry.service';
import { consumeOrReturnProjectSiteMaterial, transferToProjectSite } from './extensions/project-site.service';
import { postProductionBackflush } from './extensions/manufacturing-backflush.service';
import { generateWavePickList, suggestPutawayBins } from './extensions/wms.service';
import { postPosSaleDeduction } from './extensions/retail-pos.service';
import { evaluateDdmrpBuffers, upsertDdmrpBuffer } from './advanced/ddmrp.service';
import { dispatchPendingOutboxWebhooks } from './advanced/webhook.service';
import { exportEpcis2Document } from './advanced/epcis.service';
import { calculatePeriodicUnitPrice, postPeriodicUnitPriceRevaluation } from './advanced/material-ledger.service';
import { INVENTORY_OPENAPI_SPEC } from './advanced/inventory-openapi';

export const inventoryRouter = Router();

inventoryRouter.use((req, res, next) => {
  if (req.method.toUpperCase() !== 'DELETE') return next();
  return requireModulePermission('INVENTORY', 'delete')(req, res, next);
});

function requireCompany(req: Request): string {
  const cid = req.companyId;
  if (!cid) throw new ForbiddenError('Pilih company sebelum mengakses inventory.');
  return cid;
}

const requireInventoryAdminWrite = (req: Request, res: Response, next: NextFunction) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) return next();
  return requireModuleTier('INVENTORY', 1)(req, res, next);
};

// =============================================================================
// UNIVERSAL INVENTORY V2 OVERVIEW & CANONICAL BALANCES
// =============================================================================

inventoryRouter.get('/overview', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const data = await getInventoryOverviewAndBalances(companyId, req.user?.tenant_id);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.get('/balances', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const data = await getInventoryOverviewAndBalances(companyId, req.user?.tenant_id);
    res.json({ results: data.balances, kpis: data.kpis });
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// STOCK MOVEMENTS POST & REVERSAL
// =============================================================================

inventoryRouter.post(
  '/movements/:id/post',
  requireModulePermission('INVENTORY', 'approve'),
  requireModuleTier('INVENTORY', 2),
  enforceSoD({
    getCreatorId: async (req) => {
      const move = await prisma.inv_stock_move.findFirst({
        where: { id: req.params.id, company_id: req.companyId },
        select: { created_by_id: true },
      });
      return move?.created_by_id ?? null;
    },
    action: 'post_stock_move',
  }),
  async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const updated = await postStockMove(req.params.id, companyId, req.user!.id, undefined, {
      inventoryOwnerId: req.body?.inventory_owner_id,
      conditionStatus: req.body?.condition_status,
    });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/movements/:id/reverse', requireModulePermission('INVENTORY', 'approve'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await reverseStockMove(req.params.id, companyId, req.user!.id, req.body?.reason);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/stock-moves/:id/reverse', requireModulePermission('INVENTORY', 'approve'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await reverseStockMove(req.params.id, companyId, req.user!.id, req.body?.reason);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// 2-STAGE EXCLUSIVE RESERVATIONS (RESERVE -> ALLOCATE -> FULFILL / RELEASE)
// =============================================================================

inventoryRouter.post('/reservations/reserve', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await createStockReservation({
      companyId,
      tenantId: req.user?.tenant_id,
      userId: req.user!.id,
      productId: String(req.body.product_id || '').trim(),
      warehouseLocationId: String(req.body.warehouse_location_id || '').trim(),
      quantity: req.body.quantity ?? req.body.reserved_quantity ?? 0,
      sourceType: req.body.source_type,
      sourceReferenceId: req.body.source_reference_id,
      projectId: req.body.project_id,
      salesOrderLineId: req.body.sales_order_line_id,
      productionOrderId: req.body.production_order_id,
      lotId: req.body.lot_id,
      serialNumberId: req.body.serial_number_id,
      requiredDate: req.body.required_date,
      expiresAt: req.body.expires_at,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/reservations/:id/allocate', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await allocateStockReservation({
      id: req.params.id,
      companyId,
      quantity: req.body?.quantity,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/reservations/:id/fulfill', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await fulfillStockReservation({
      id: req.params.id,
      companyId,
      userId: req.user!.id,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/reservations/:id/release', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await releaseStockReservation({
      id: req.params.id,
      companyId,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// 3-EVENT INTER-WAREHOUSE TRANSFERS (DISPATCH -> RECEIVE -> DISCREPANCY)
// =============================================================================

inventoryRouter.get('/transfers', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const data = await getInventoryOverviewAndBalances(companyId, req.user?.tenant_id);
    res.json({ results: data.transfers });
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/transfers', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await createTransferOrder({
      companyId,
      tenantId: req.user?.tenant_id,
      userId: req.user!.id,
      sourceLocationId: String(req.body.source_location_id || '').trim(),
      destinationLocationId: String(req.body.destination_location_id || '').trim(),
      projectId: req.body.project_id,
      notes: req.body.notes,
      lines: Array.isArray(req.body.lines) ? req.body.lines : [],
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/transfers/:id/approve', requireModulePermission('INVENTORY', 'approve'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await approveTransferOrder({
      id: req.params.id,
      companyId,
      userId: req.user!.id,
      actorUser: req.user,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/transfers/:id/dispatch', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await dispatchTransferOrder({
      id: req.params.id,
      companyId,
      userId: req.user!.id,
      actorUser: req.user,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/transfers/:id/receive', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await receiveTransferOrder({
      id: req.params.id,
      companyId,
      userId: req.user!.id,
      actorUser: req.user,
      receiptLines: req.body?.receipt_lines,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/transfers/:id/resolve-discrepancy', requireModulePermission('INVENTORY', 'approve'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await resolveTransferDiscrepancy({
      id: req.params.id,
      companyId,
      userId: req.user!.id,
      notes: req.body?.notes,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// STOCK OPNAME APPROVAL (WITH SOD) & ASSET CAPITALIZATION / CUSTODIAN BRIDGE
// =============================================================================

inventoryRouter.post('/opname/:id/approve', requireModulePermission('INVENTORY', 'approve'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await approveStockCount({
      id: req.params.id,
      companyId,
      userId: req.user!.id,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/stock-counts/:id/approve', requireModulePermission('INVENTORY', 'approve'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await approveStockCount({
      id: req.params.id,
      companyId,
      userId: req.user!.id,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/assets/capitalize', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await capitalizeAssetIdempotent({
      companyId,
      tenantId: req.user?.tenant_id,
      userId: req.user!.id,
      productId: String(req.body.product_id || '').trim(),
      serialNumberId: req.body.serial_number_id,
      serialNumberText: req.body.serial_number,
      sourceGoodsReceiptId: req.body.source_goods_receipt_id,
      sourceGoodsReceiptLineId: req.body.source_goods_receipt_line_id,
      warehouseLocationId: req.body.warehouse_location_id,
      departmentId: req.body.department_id,
      projectId: req.body.project_id,
      acquisitionCost: req.body.acquisition_cost ?? 0,
      usefulLifeMonths: req.body.useful_life_months ? Number(req.body.useful_life_months) : undefined,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/assets/:id/assign-custodian', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await assignAssetCustodian({
      assetId: req.params.id,
      companyId,
      tenantId: req.user?.tenant_id,
      actorUserId: req.user!.id,
      assignmentType: req.body.assignment_type,
      custodianUserId: req.body.custodian_user_id,
      custodianEmpId: req.body.custodian_emp_id,
      departmentId: req.body.department_id,
      projectId: req.body.project_id,
      locationId: req.body.location_id,
      conditionStatus: req.body.condition_status,
      notes: req.body.notes,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.get('/reconcile/verify', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await verifyInventoryReconciliation(companyId);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/reconcile/verify', requireModuleTier('INVENTORY', 1), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await verifyInventoryReconciliation(companyId);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.use('/uom-conversions', createCrudRouter({ modelName: 'master_uom_conversion' }));
inventoryRouter.use('/product-variants', createCrudRouter({
  modelName: 'master_product_variant',
  searchFields: ['variant_sku', 'variant_name', 'barcode'],
}));
inventoryRouter.get('/locations/virtual', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const locations = await ensureAllVirtualLocations(prisma, companyId, req.user?.tenant_id);
    res.json({ results: locations, purpose: VIRTUAL_COUNTERPART_PURPOSE });
  } catch (err) {
    next(err);
  }
});
inventoryRouter.post('/locations/ensure-virtual', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const locations = await ensureAllVirtualLocations(prisma, companyId, req.user?.tenant_id);
    res.json({ results: locations });
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// PHASE 2: CONFIGURABLE WORKFLOW RULES, WAREHOUSE ABAC SCOPES & INTERCOMPANY STO
// =============================================================================

inventoryRouter.use('/workflow-rules', requireInventoryAdminWrite, createCrudRouter({
  modelName: 'inv_workflow_rule',
  searchFields: ['document_type', 'from_status', 'to_status', 'action_name'],
}));
inventoryRouter.use('/warehouse-scopes', requireInventoryAdminWrite, createCrudRouter({
  modelName: 'inv_warehouse_user_scope',
}));

inventoryRouter.get('/intercompany-stos', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const rows = await (prisma as any).inv_intercompany_sto.findMany({
      where: {
        OR: [{ requesting_company_id: companyId }, { supplying_company_id: companyId }],
      },
      orderBy: { created_at: 'desc' },
      take: 100,
    });
    res.json({ results: rows });
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/intercompany-stos', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await createIntercompanySto({
      tenantId: req.user?.tenant_id,
      userId: req.user!.id,
      requestingCompanyId: companyId,
      requestingLocationId: String(req.body?.requesting_location_id || ''),
      supplyingCompanyId: String(req.body?.supplying_company_id || ''),
      supplyingLocationId: String(req.body?.supplying_location_id || ''),
      notes: req.body?.notes,
      lines: Array.isArray(req.body?.lines) ? req.body.lines : [],
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post(
  '/intercompany-stos/:id/approve',
  requireModulePermission('INVENTORY', 'approve'),
  requireModuleTier('INVENTORY', 2),
  enforceSoD({
    getCreatorId: async (req) => {
      const sto = await (prisma as any).inv_intercompany_sto.findFirst({
        where: { id: req.params.id, OR: [{ requesting_company_id: req.companyId }, { supplying_company_id: req.companyId }] },
        select: { created_by_id: true },
      });
      return sto?.created_by_id ?? null;
    },
    action: 'approve_intercompany_sto',
  }),
  async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await approveIntercompanySto(req.params.id, companyId, req.user!.id);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/intercompany-stos/:id/dispatch', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await dispatchIntercompanySto(req.params.id, companyId, req.user!.id);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/intercompany-stos/:id/receive', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await receiveIntercompanySto(req.params.id, companyId, req.user!.id);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// PHASE 3: COMPOSABLE INDUSTRY EXTENSIONS (FEATURE-FLAGGED PER COMPANY)
// =============================================================================

inventoryRouter.get('/extensions', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const results = await listCompanyExtensions(companyId);
    res.json({ results });
  } catch (err) {
    next(err);
  }
});

inventoryRouter.put('/extensions/:code', requireModuleTier('INVENTORY', 1), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await setCompanyExtension({
      companyId,
      tenantId: req.user?.tenant_id,
      userId: req.user!.id,
      extensionCode: req.params.code,
      isEnabled: Boolean(req.body?.is_enabled),
      configJson: req.body?.config_json !== undefined ? String(req.body.config_json) : undefined,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/extensions/project-site/transfer', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await transferToProjectSite({
      companyId,
      tenantId: req.user?.tenant_id,
      userId: req.user!.id,
      projectId: String(req.body?.project_id || ''),
      sourceLocationId: String(req.body?.source_location_id || ''),
      lines: Array.isArray(req.body?.lines) ? req.body.lines : [],
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/extensions/project-site/consume-or-return', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await consumeOrReturnProjectSiteMaterial({
      companyId,
      tenantId: req.user?.tenant_id,
      userId: req.user!.id,
      projectId: String(req.body?.project_id || ''),
      mode: req.body?.mode === 'RETURN_EXCESS' ? 'RETURN_EXCESS' : 'CONSUME',
      destinationLocationId: req.body?.destination_location_id ?? null,
      lines: Array.isArray(req.body?.lines) ? req.body.lines : [],
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/extensions/manufacturing/backflush', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await postProductionBackflush({
      companyId,
      tenantId: req.user?.tenant_id,
      userId: req.user!.id,
      productionOrderId: String(req.body?.production_order_id || ''),
      outputQuantity: req.body?.output_quantity ?? 0,
      componentSourceLocationId: String(req.body?.component_source_location_id || ''),
      finishedGoodsLocationId: String(req.body?.finished_goods_location_id || ''),
      lotId: req.body?.lot_id ?? null,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.get('/extensions/wms/putaway-suggestions', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const results = await suggestPutawayBins({
      companyId,
      warehouseId: req.query.warehouse_id ? String(req.query.warehouse_id) : null,
      productId: String(req.query.product_id || ''),
    });
    res.json({ results });
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/extensions/wms/pick-list', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await generateWavePickList({
      companyId,
      warehouseId: req.body?.warehouse_id ?? null,
      items: Array.isArray(req.body?.items) ? req.body.items : [],
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/extensions/retail-pos/deduct', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await postPosSaleDeduction({
      companyId,
      tenantId: req.user?.tenant_id,
      userId: req.user!.id,
      storeLocationId: String(req.body?.store_location_id || ''),
      receiptNumber: String(req.body?.receipt_number || ''),
      lines: Array.isArray(req.body?.lines) ? req.body.lines : [],
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// PHASE 4: DDMRP, OUTBOUND WEBHOOKS, GS1 EPCIS 2.0, MATERIAL LEDGER & OPENAPI
// =============================================================================

inventoryRouter.get('/ddmrp/buffers', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const results = await evaluateDdmrpBuffers(companyId);
    res.json({ results });
  } catch (err) {
    next(err);
  }
});

inventoryRouter.put('/ddmrp/buffers/:productId', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await upsertDdmrpBuffer({
      companyId,
      tenantId: req.user?.tenant_id,
      productId: req.params.productId,
      warehouseId: req.body?.warehouse_id ?? null,
      adu: Number(req.body?.adu ?? 0),
      dltDays: Number(req.body?.dlt_days ?? 0),
      ltf: req.body?.ltf !== undefined ? Number(req.body.ltf) : undefined,
      vf: req.body?.vf !== undefined ? Number(req.body.vf) : undefined,
      moq: req.body?.moq !== undefined ? Number(req.body.moq) : undefined,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.use('/webhooks', requireInventoryAdminWrite, createCrudRouter({
  modelName: 'inv_webhook_subscription',
  searchFields: ['name', 'target_url', 'event_types'],
}));

inventoryRouter.post('/outbox-events/dispatch-webhooks', requireModulePermission('INVENTORY', 'write'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const result = await dispatchPendingOutboxWebhooks(companyId, Number(req.body?.limit ?? 25));
    res.json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.get('/epcis/events', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const doc = await exportEpcis2Document({
      companyId,
      productId: req.query.product_id ? String(req.query.product_id) : undefined,
      lotId: req.query.lot_id ? String(req.query.lot_id) : undefined,
      serialNumberId: req.query.serial_number_id ? String(req.query.serial_number_id) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
    });
    res.json(doc);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.get('/material-ledger/pup', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const now = new Date();
    const defaultStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const periodStart = req.query.period_start ? new Date(String(req.query.period_start)) : defaultStart;
    const periodEnd = req.query.period_end ? new Date(String(req.query.period_end)) : now;
    const results = await calculatePeriodicUnitPrice({
      companyId,
      productId: req.query.product_id ? String(req.query.product_id) : undefined,
      periodStart,
      periodEnd,
      varianceAmount: req.query.variance_amount ? Number(req.query.variance_amount) : undefined,
    });
    res.json({ period_start: periodStart, period_end: periodEnd, results });
  } catch (err) {
    next(err);
  }
});

inventoryRouter.post('/material-ledger/pup/post', requireModuleTier('INVENTORY', 1), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = requireCompany(req);
    const now = new Date();
    const defaultStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const periodStart = req.body?.period_start ? new Date(String(req.body.period_start)) : defaultStart;
    const periodEnd = req.body?.period_end ? new Date(String(req.body.period_end)) : now;
    const result = await postPeriodicUnitPriceRevaluation({
      companyId,
      tenantId: req.user?.tenant_id,
      userId: req.user!.id,
      periodStart,
      periodEnd,
      varianceAmount: req.body?.variance_amount ? Number(req.body.variance_amount) : undefined,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

inventoryRouter.get('/openapi.json', (_req: Request, res: Response) => {
  res.json(INVENTORY_OPENAPI_SPEC);
});
inventoryRouter.use('/inventory-owners', createCrudRouter({ modelName: 'inv_inventory_owner', searchFields: ['owner_code', 'owner_name'] }));
inventoryRouter.use(
  '/costing-policies',
  (req, res, next) =>
    ['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())
      ? next()
      : requireModuleTier('INVENTORY', 1)(req, res, next),
  createCrudRouter({ modelName: 'inv_costing_policy' }),
);
inventoryRouter.use('/outbox-events', createCrudRouter({ modelName: 'inv_outbox_event', readOnly: true }));

const serializeInternalDocument = (row: {
  id: string;
  title: string;
  category: string;
  description: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  checksum: string;
  created_at: Date;
  created_by_id: string | null;
}) => {
  const isLink = row.mime_type === 'text/uri-list';
  return {
    ...row,
    is_link: isLink,
    external_url: isLink ? row.file_name : null,
  };
};

inventoryRouter.get('/internal-documents', async (req, res, next) => {
  try {
    if (!req.companyId) throw new ForbiddenError('Pilih company sebelum mengakses dokumen internal.');
    const rows = await prisma.inv_internal_document.findMany({
      where: { company_id: req.companyId },
      orderBy: { created_at: 'desc' },
      take: 200,
      select: { id: true, title: true, category: true, description: true, file_name: true, mime_type: true, file_size: true, checksum: true, created_at: true, created_by_id: true },
    });
    res.json(rows.map(serializeInternalDocument));
  } catch (error) { next(error); }
});

inventoryRouter.post('/internal-documents', async (req, res, next) => {
  try {
    if (!req.companyId || !req.user?.id) throw new ForbiddenError('Pilih company dan user aktif sebelum mengunggah dokumen.');
    const { title, category, description, file_name, mime_type, content_base64, external_url } = req.body ?? {};
    const normalizedTitle = typeof title === 'string' ? title.trim() : '';
    if (!normalizedTitle || normalizedTitle.length > 200) throw new ValidationError('Judul dokumen wajib diisi dan maksimal 200 karakter.');
    const normalizedCategory = typeof category === 'string' ? category.trim().toUpperCase() : 'GENERAL';
    if (!normalizedCategory || normalizedCategory.length > 60) throw new ValidationError('Kategori dokumen tidak valid.');
    const normalizedDescription = typeof description === 'string' ? description.trim().slice(0, 2000) : '';

    const rawExternalUrl = typeof external_url === 'string' ? external_url.trim() : '';
    let safeName = '';
    let normalizedMime = '';
    let content: Buffer<ArrayBuffer>;

    if (rawExternalUrl) {
      if (rawExternalUrl.length > 2000) throw new ValidationError('URL link maksimal 2000 karakter.');
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(rawExternalUrl);
      } catch {
        throw new ValidationError('Format URL link tidak valid. Gunakan awalan http:// atau https://.');
      }
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        throw new ValidationError('URL link hanya mendukung protokol http:// atau https://.');
      }
      safeName = parsedUrl.toString();
      normalizedMime = 'text/uri-list';
      content = Buffer.from(safeName, 'utf8');
    } else {
      safeName = typeof file_name === 'string' ? file_name.trim().replace(/[\\/\\r\\n\u0000]/g, '_') : '';
      normalizedMime = typeof mime_type === 'string' ? mime_type.trim().toLowerCase() : '';
      const allowedMime = new Set([
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword', 'text/csv', 'text/plain', 'application/zip',
        'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime', 'audio/mpeg', 'audio/wav', 'audio/ogg',
      ]);
      if (!safeName || safeName.length > 255 || !allowedMime.has(normalizedMime) || typeof content_base64 !== 'string' || !content_base64 || content_base64.length > 9_900_000) throw new ValidationError('File tidak valid. Format yang didukung: dokumen, spreadsheet, gambar, audio, video, dan ZIP; ukuran maksimum 7 MB.');
      content = Buffer.from(content_base64, 'base64');
      if (!content.length || content.length > 7 * 1024 * 1024 || content.toString('base64') !== content_base64) throw new ValidationError('Konten file tidak valid atau ukuran melebihi 7 MB.');
    }

    const saved = await prisma.inv_internal_document.create({ data: {
      id: crypto.randomUUID(), tenant_id: req.user.tenant_id, company_id: req.companyId, created_by_id: req.user.id,
      title: normalizedTitle, category: normalizedCategory,
      description: normalizedDescription,
      file_name: safeName, mime_type: normalizedMime, file_size: content.length,
      checksum: crypto.createHash('sha256').update(content).digest('hex'), content,
    }, select: { id: true, title: true, category: true, description: true, file_name: true, mime_type: true, file_size: true, checksum: true, created_at: true, created_by_id: true } });
    res.status(201).json(serializeInternalDocument(saved));
  } catch (error) { next(error); }
});

inventoryRouter.get('/internal-documents/:id/download', async (req, res, next) => {
  try {
    if (!req.companyId) throw new ForbiddenError('Pilih company sebelum mengakses dokumen internal.');
    const document = await prisma.inv_internal_document.findFirst({ where: { id: req.params.id, company_id: req.companyId } });
    if (!document) throw new NotFoundError('Internal Document');
    const encodedName = encodeURIComponent(document.file_name).replace(/['()]/g, escape);
    res.setHeader('Content-Type', document.mime_type);
    res.setHeader('Content-Length', String(document.file_size));
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodedName}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(Buffer.from(document.content));
  } catch (error) { next(error); }
});

async function assertDraftMove(req: Request, id: string) {
  const move = await prisma.inv_stock_move.findFirst({ where: { id, company_id: req.companyId } });
  if (!move || move.status === 'COMPLETED') throw new ValidationError('Movement tidak valid atau sudah diposting.');
}

// Custom action: complete stock-move
/**
 * POST route handler: `/stock-moves/:id/complete`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Uses Prisma model(s) `inv_stock_move` in the handler path.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
inventoryRouter.post(
  '/stock-moves/:id/complete',
  requireModulePermission('INVENTORY', 'approve'),
  requireModuleTier('INVENTORY', 2),
  enforceSoD({
    getCreatorId: async (req) => {
      const move = await prisma.inv_stock_move.findFirst({
        where: { id: req.params.id, company_id: req.companyId },
        select: { created_by_id: true },
      });
      return move?.created_by_id ?? null;
    },
    action: 'complete_stock_move',
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.companyId) throw new ForbiddenError('Pilih company sebelum mengakses inventory.');
      const updated = await postStockMove(req.params.id, req.companyId, req.user!.id);
      res.json(updated);
    } catch (err) {
      next(err);
    }
  },
);

// REST ViewSets
const stockMoveStatusGuard = {
  beforeCreate: (_req: Request, data: any) => {
    const { status: _s, ...rest } = data;
    return { ...rest, status: 'DRAFT' };
  },
  beforeUpdate: (_req: Request, data: any, existing: any) => {
    const currentStatus = String(existing?.status || '').toUpperCase();
    if (['COMPLETED', 'POSTED', 'REVERSED', 'CANCELLED'].includes(currentStatus)) {
      throw new ValidationError(`Stock move berstatus ${currentStatus} tidak dapat diubah.`);
    }
    const { status: _s, ...rest } = data;
    return rest;
  },
  beforeDelete: (_req: Request, existing: any) => {
    const currentStatus = String(existing?.status || '').toUpperCase();
    if (['COMPLETED', 'POSTED', 'REVERSED'].includes(currentStatus)) {
      throw new ValidationError(`Stock move berstatus ${currentStatus} tidak dapat dihapus.`);
    }
  },
};

inventoryRouter.use('/stock-move-lines', createCrudRouter({ modelName: 'inv_stock_move_line',
  beforeCreate: async (req, data) => { await assertDraftMove(req, data.stock_move_id); return data; },
  beforeUpdate: async (req, data, existing) => { await assertDraftMove(req, existing.stock_move_id); if (data.stock_move_id) await assertDraftMove(req, data.stock_move_id); return data; },
  beforeDelete: async (req, existing) => { await assertDraftMove(req, existing.stock_move_id); },
}));
inventoryRouter.use('/stock-moves', createCrudRouter({ modelName: 'inv_stock_move', searchFields: ['movement_number', 'movement_type'], ...stockMoveStatusGuard }));
inventoryRouter.use('/stock-movements', createCrudRouter({ modelName: 'inv_stock_move', searchFields: ['movement_number', 'movement_type'], ...stockMoveStatusGuard }));
const stockReservationGuard = {
  beforeCreate: (_req: Request, data: any) => {
    const { status: _s, ...rest } = data;
    return { ...rest, status: 'PENDING' };
  },
  beforeUpdate: (_req: Request, data: any, existing: any) => {
    const currentStatus = String(existing?.status || '').toUpperCase();
    if (['FULFILLED', 'RELEASED', 'CANCELLED'].includes(currentStatus)) {
      throw new ValidationError(`Stock reservation berstatus ${currentStatus} tidak dapat diubah.`);
    }
    const { status: _s, ...rest } = data;
    return rest;
  },
  beforeDelete: (_req: Request, existing: any) => {
    const currentStatus = String(existing?.status || '').toUpperCase();
    if (['ALLOCATED', 'FULFILLED'].includes(currentStatus)) {
      throw new ValidationError(`Stock reservation berstatus ${currentStatus} tidak dapat dihapus.`);
    }
  },
};

inventoryRouter.use('/stock-reservations', createCrudRouter({ modelName: 'inv_stock_reservation', ...stockReservationGuard }));
inventoryRouter.use('/reservations', createCrudRouter({ modelName: 'inv_stock_reservation', ...stockReservationGuard }));
inventoryRouter.use('/stock-ledgers', createCrudRouter({ modelName: 'inv_stock_ledger_entry', readOnly: true }));
inventoryRouter.use('/stock-balances', createCrudRouter({ modelName: 'inv_stock_balance', readOnly: true }));
inventoryRouter.use('/stock-counts', createCrudRouter({
  modelName: 'inv_stock_count',
  searchFields: ['count_number'],
  beforeCreate: (_req, data) => {
    const { status: _s, ...rest } = data;
    return { ...rest, status: 'DRAFT' };
  },
  beforeUpdate: (_req, data, existing) => {
    const currentStatus = String(existing?.status || '').toUpperCase();
    if (['APPROVED', 'COMPLETED', 'POSTED'].includes(currentStatus)) {
      throw new ValidationError(`Stock count berstatus ${currentStatus} tidak dapat diubah.`);
    }
    const { status: _s, ...rest } = data;
    return rest;
  },
  beforeDelete: (_req, existing) => {
    const currentStatus = String(existing?.status || '').toUpperCase();
    if (['APPROVED', 'COMPLETED', 'POSTED'].includes(currentStatus)) {
      throw new ValidationError(`Stock count berstatus ${currentStatus} tidak dapat dihapus.`);
    }
  },
}));
const assertDraftStockCount = async (req: Request, stockCountId: unknown) => {
  const id = String(stockCountId || '').trim();
  if (!id) throw new ValidationError('stock_count_id wajib diisi.');
  const sc = await prisma.inv_stock_count.findFirst({
    where: { id, company_id: req.companyId },
    select: { status: true },
  });
  if (!sc) throw new NotFoundError('StockCount');
  if (['APPROVED', 'COMPLETED', 'POSTED'].includes(String(sc.status || '').toUpperCase())) {
    throw new ValidationError('Baris stock count yang sudah disetujui/diposting tidak dapat diubah.');
  }
};

inventoryRouter.use('/stock-count-lines', createCrudRouter({
  modelName: 'inv_stock_count_line',
  beforeCreate: async (req, data) => {
    await assertDraftStockCount(req, data?.stock_count_id);
    return data;
  },
  beforeUpdate: async (req, data, existing) => {
    await assertDraftStockCount(req, existing?.stock_count_id);
    if (data?.stock_count_id && data.stock_count_id !== existing?.stock_count_id) {
      await assertDraftStockCount(req, data.stock_count_id);
    }
    return data;
  },
  beforeDelete: async (req, existing) => {
    await assertDraftStockCount(req, existing?.stock_count_id);
  },
}));
inventoryRouter.use('/valuation-layers', createCrudRouter({ modelName: 'inv_valuation_layer', readOnly: true }));
inventoryRouter.use('/lots', createCrudRouter({ modelName: 'inv_lot', searchFields: ['lot_number'] }));
inventoryRouter.use('/serial-numbers', createCrudRouter({ modelName: 'inv_serial_number', searchFields: ['serial_number'] }));
