/**
 * File: backend-express/src/modules/core/core.routes.ts
 *
 * Purpose: Implements Express API routing responsibilities for the core domain.
 * Responsibility: Defines the executable contracts in this file and connects them to their callers without owning unrelated domain behavior.
 * Integration: Used through static imports, Express/Next framework discovery, or an explicit npm/script entry point as applicable.
 * Dependencies and side effects: See each documented function; database, browser storage, network, and response mutations are called out where present.
 */
import { randomUUID } from 'crypto';
import { Router, Request, Response, NextFunction } from 'express';
import prisma from '../../config/database';
import { CoreService } from './core.service';
import { authenticate } from '../../middlewares/auth.middleware';
import { createCrudRouter } from '../../utils/crud-factory';
import { requireAdminForWrite, requireRole, requireSuperAdminForWrite, requireSuperuser } from '../../middlewares/rbac.middleware';
import { isCompanyAdmin, isCompanyTenant, isSuperAdmin, RoleCode } from '../../types/roles';
import { ForbiddenError, ValidationError } from '../../utils/errors';
import { MarbotTenantService } from '../marbot/brain/tenant/tenant.service';
import { assertNativeMarbotStorageReady } from '../marbot/brain/runtime.service';
import { env } from '../../config/env';
import { crmIntegrationAdminRouter } from '../crm/crm-integration.routes';
import { crmWhatsAppAdminRouter } from '../crm/crm-whatsapp.routes';

const requireFinanceOrAdminForCompanyWrite = (req: Request, _res: Response, next: NextFunction): void => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (!req.user) return next(new ForbiddenError('Autentikasi diperlukan.'));
  const activeRole = req.user.active_role_code ?? req.user.roles[0] ?? '';
  if (isSuperAdmin(req.user.roles) || isCompanyTenant(req.user.roles) || activeRole === RoleCode.COMPANY_ADMIN || activeRole === RoleCode.FINANCE) return next();
  return next(new ForbiddenError('Profil perusahaan hanya dapat diubah oleh Finance, Company Admin, atau Super Admin.'));
};

export const coreRouter = Router();

// Integration credentials are provisioned by the company administrator. The
// router never exposes stored ciphertext or cleartext secrets on reads.
coreRouter.use('/integration-sources', crmIntegrationAdminRouter);
coreRouter.use('/whatsapp', crmWhatsAppAdminRouter);
export const feedShortcutRouter = Router();

coreRouter.get('/app-notifications', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const cursor = req.query.cursor;
    if (cursor !== undefined && (typeof cursor !== 'string' || !cursor || cursor.length > 128)) throw new ValidationError('Cursor notifikasi tidak valid.');
    res.json(await CoreService.getAppNotifications(req.user!.id, req.companyId ?? null, cursor as string | undefined));
  } catch (error) { next(error); }
});

coreRouter.get('/notifications', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const status = (req.query.status as 'all' | 'unread' | 'read') || 'all';
    const result = await CoreService.getNotifications(req.user!.id, req.companyId ?? null, status);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

coreRouter.patch('/notifications/:id/read', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    await CoreService.markAsRead(req.params.id, req.user!.id, req.companyId ?? null);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

coreRouter.post('/notifications/mark-all-read', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    await CoreService.markAllAsRead(req.user!.id, req.companyId ?? null);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// Sidebar Feed endpoints
/**
 * GET route handler: `/sidebar-feed`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
coreRouter.get('/sidebar-feed', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await CoreService.getSidebarFeed(req.user!.id, req.companyId ?? null);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/sidebar-feed/mark-read`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
coreRouter.post('/sidebar-feed/mark-read', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await CoreService.markNotificationsRead(req.user!.id, req.companyId ?? null);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Recent Items endpoints
/**
 * GET route handler: `/recent-items`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
coreRouter.get('/recent-items', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await CoreService.getRecentItems(req.user!.id, req.companyId ?? null);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/recent-items/track`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
coreRouter.post('/recent-items/track', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await CoreService.trackRecentItem(req.user!.id, req.body, req.user!.tenant_id, req.companyId ?? null);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/track-recent`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
coreRouter.post('/track-recent', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await CoreService.trackRecentItem(req.user!.id, req.body, req.user!.tenant_id, req.companyId ?? null);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Top-level direct shortcuts
/**
 * GET route handler: `/sidebar-feed`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
feedShortcutRouter.get('/sidebar-feed', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await CoreService.getSidebarFeed(req.user!.id, req.companyId ?? null);
    res.json(result);
  } catch (err) {
    next(err);
  }
});
/**
 * POST route handler: `/sidebar-feed/mark-read`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
feedShortcutRouter.post('/sidebar-feed/mark-read', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await CoreService.markNotificationsRead(req.user!.id, req.companyId ?? null);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

feedShortcutRouter.get('/notifications', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const status = (req.query.status as 'all' | 'unread' | 'read') || 'all';
    const result = await CoreService.getNotifications(req.user!.id, req.companyId ?? null, status);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

feedShortcutRouter.patch('/notifications/:id/read', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    await CoreService.markAsRead(req.params.id, req.user!.id, req.companyId ?? null);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

feedShortcutRouter.post('/notifications/mark-all-read', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    await CoreService.markAllAsRead(req.user!.id, req.companyId ?? null);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});
/**
 * GET route handler: `/recent-items`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
feedShortcutRouter.get('/recent-items', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await CoreService.getRecentItems(req.user!.id, req.companyId ?? null);
    res.json(result);
  } catch (err) {
    next(err);
  }
});
/**
 * POST route handler: `/recent-items/track`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
feedShortcutRouter.post('/recent-items/track', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await CoreService.trackRecentItem(req.user!.id, req.body, req.user!.tenant_id, req.companyId ?? null);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Company Module Entitlement Endpoints
/**
 * GET route handler: `/company-modules/my-modules`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
coreRouter.get('/company-modules/my-modules', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.companyId) {
      res.json({ results: CoreService.ALL_MODULE_CODES.map((code) => ({ module_code: code, enabled: false })) });
      return;
    }
    const modules = await CoreService.getCompanyModules(req.companyId);
    res.json({ results: modules });
  } catch (err) {
    next(err);
  }
});

/**
 * GET route handler: `/companies/:id/modules`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
coreRouter.get('/companies/:id/modules', authenticate, requireSuperuser, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const modules = await CoreService.getCompanyModules(req.params.id);
    res.json({ results: modules });
  } catch (err) {
    next(err);
  }
});

/**
 * handleSetCompanyModule implements a named function within this file's Express API routing boundary.
 *
 * Input/output: Uses the typed parameters in the signature and returns the value or Promise produced by the implementation.
 * Dependencies: Calls only the imported services/utilities and local helpers referenced in its body.
 * Data/side effects: No database operation is implied unless explicitly present in the implementation.
 * Failure behavior: Validation, authorization, persistence, or dependency errors are returned/thrown according to the existing caller contract.
 */
const handleSetCompanyModule = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const roles = req.user?.roles ?? [];
    const superAdmin = isSuperAdmin(roles);
    const companyAdmin = req.user?.active_role_code === RoleCode.COMPANY_ADMIN;
    if (!superAdmin && !companyAdmin) {
      throw new ForbiddenError('Hanya Super Admin atau Company Admin yang dapat mengatur akses modul.');
    }
    if (!superAdmin && req.companyId !== req.params.id) {
      throw new ForbiddenError('Company Admin hanya dapat mengatur akses company aktifnya sendiri.');
    }

    // Module activation represents the commercial entitlement boundary and
    // remains exclusive to Super Admin. Company Admin may tune read/write for
    // its own company, but cannot activate a module that was not provisioned.
    const current = await CoreService.getCompanyModules(req.params.id);
    const currentModule = current.find((item) => item.module_code === req.params.moduleCode.trim().toUpperCase());
    if (!currentModule) throw new ValidationError('Module tidak ditemukan dalam katalog sistem.');
    if (!superAdmin && typeof req.body.enabled === 'boolean' && req.body.enabled !== currentModule.enabled) {
      throw new ForbiddenError('Aktivasi modul hanya dapat dilakukan oleh Super Admin.');
    }
    if (!superAdmin && !currentModule.enabled) {
      throw new ForbiddenError('Module belum diaktifkan oleh Super Admin.');
    }

    const result = await CoreService.setCompanyModuleAccess(
      req.params.id,
      req.params.moduleCode,
      {
        enabled: req.body.enabled,
        allow_read: req.body.allow_read,
        allow_write: req.body.allow_write,
        enabledById: req.user?.id,
      },
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
};

/**
 * PATCH route handler: `/companies/:id/modules/:moduleCode`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
coreRouter.patch('/companies/:id/modules/:moduleCode', authenticate, handleSetCompanyModule);
/**
 * PUT route handler: `/companies/:id/modules/:moduleCode`.
 *
 * Contract: Receives the authenticated/scoped Express request according to the middleware mounted before this router, validates route-specific input, and writes the HTTP response.
 * Authorization: Inherits authentication, tenant, entitlement, RBAC, idempotency, and audit rules from `app.ts` plus any middleware passed to this registration.
 * Data/side effects: Delegates to the referenced service or performs the operation shown in the handler.
 * Errors: Expected failures are forwarded to the global error middleware through `next` or the route's explicit error response.
 */
coreRouter.put('/companies/:id/modules/:moduleCode', authenticate, handleSetCompanyModule);

// Company Bootstrap & Bulk Module Provisioning (Super Admin exclusive)
/**
 * POST route handler: `/companies/bootstrap`.
 * Super Admin creates a company, initial currency, module presets, and initial admin in one step.
 */
coreRouter.post('/companies/bootstrap', authenticate, requireSuperuser, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await CoreService.bootstrapCompany(req.body, req.user?.id);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * POST route handler: `/companies/:id/modules/batch`.
 * Super Admin updates multiple company modules in bulk.
 */
coreRouter.post('/companies/:id/modules/batch', authenticate, requireSuperuser, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const modules = Array.isArray(req.body?.modules) ? req.body.modules : [];
    const result = await CoreService.setCompanyModulesBulk(req.params.id, modules, req.user?.id);
    res.json({ results: result });
  } catch (err) {
    next(err);
  }
});

// ============================================================================
// MarBot Chatbot Tenant Configuration (Super Admin Only)
// ============================================================================

/**
 * GET /tenants/:tenantId/marbot-config
 * Retrieves MarBot config for a tenant with secrets masked.
 */
coreRouter.get('/tenants/:tenantId/marbot-config', authenticate, requireSuperuser, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { tenantId } = req.params;
    if (env.MARBOT_RUNTIME !== 'external') {
      const persistenceReady = await assertNativeMarbotStorageReady({ tenant_id: tenantId }).then(() => true).catch(() => false);
      res.json({ tenantId, mode: 'NATIVE', source: 'ERP', configured: persistenceReady, persistenceReady, aiConfigured: Boolean(env.MARBOT_AI_API_KEY && env.MARBOT_AI_MODEL) });
      return;
    }
    const status = await MarbotTenantService.getTenantIntegrationStatus(tenantId);
    res.json(status);
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /tenants/:tenantId/marbot-config
 * Saves or updates manual MarBot chatbot credentials for a tenant in the database.
 */
coreRouter.put('/tenants/:tenantId/marbot-config', authenticate, requireSuperuser, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { tenantId } = req.params;
    const saved = await MarbotTenantService.saveLegacyConfig(tenantId, req.body || {}, req.user?.id);
    res.json({
      success: true,
      message: 'Konfigurasi Marka Plus berhasil disimpan.',
      data: {
        tenant_id: saved.tenant_id,
        external_tenant_id: saved.external_tenant_id,
        chatbot_url: saved.chatbot_url,
        configured: true,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /tenants/:tenantId/marbot-config
 * Removes MarBot configuration for a tenant (local disconnect only).
 */
coreRouter.delete('/tenants/:tenantId/marbot-config', authenticate, requireSuperuser, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { tenantId } = req.params;
    await MarbotTenantService.disconnectTenant(tenantId);
    res.json({ success: true, message: 'Konfigurasi Marka Plus berhasil dihapus.' });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /tenants/:tenantId/marbot-config/test
 * Tests connectivity to the MarBot chatbot endpoint.
 */
coreRouter.post('/tenants/:tenantId/marbot-config/test', authenticate, requireSuperuser, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { tenantId } = req.params;
    const result = await MarbotTenantService.testConnectivity(tenantId, {
      chatbotUrl: req.body?.chatbot_url,
      apiKey: req.body?.chatbot_api_key,
    });
    if (result.reachable) {
      res.json(result);
    } else {
      res.status(502).json(result);
    }
  } catch (err) {
    next(err);
  }
});

/**
 * POST /tenants/:tenantId/marbot-config/provision
 * Provisions a tenant on the Chatbot service via the Control Plane.
 */
coreRouter.post('/tenants/:tenantId/marbot-config/provision', authenticate, requireSuperuser, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { tenantId } = req.params;
    const status = await MarbotTenantService.provisionTenant(tenantId, {
      erpBaseUrl: req.body?.erp_base_url,
      adminUserId: req.user?.id,
    });
    res.json({
      success: true,
      message: 'Tenant berhasil diprovision ke layanan Marka Plus.',
      data: status,
    });
  } catch (err) {
    next(err);
  }
});

// REST ViewSets
const requirePrivilegedCoreDelete = (req: Request, res: Response, next: NextFunction) => {
  if (req.method.toUpperCase() !== 'DELETE') return next();
  return requireRole(
    RoleCode.COMPANY_ADMIN,
    RoleCode.FINANCE,
    RoleCode.DIRECTOR,
    RoleCode.PROJECT_MANAGER,
    RoleCode.OPERATIONAL_MANAGER,
  )(req, res, next);
};

// Generic Core CRUD has no single module assignment. Destructive access is
// therefore restricted to privileged active roles before record lookup.
coreRouter.use(requirePrivilegedCoreDelete);
/**
 * GET route handler: `/companies/:id/backup`.
 * Exports a JSON backup snapshot of a company and all company-scoped tables.
 * Accessible by Super Admin (any company), Company Tenant (companies in own tenant),
 * and Company Admin (own assigned company).
 */
coreRouter.get('/companies/:id/backup', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = String(req.params.id || '').trim();
    const user = req.user!;
    const roles = user.roles || [];

    if (!isSuperAdmin(roles) && !isCompanyTenant(roles) && !isCompanyAdmin(roles)) {
      res.status(403).json({ detail: 'Hanya Super Admin, Admin Tenant, atau Admin Perusahaan yang dapat mengunduh backup.' });
      return;
    }

    const company = await prisma.core_company.findUnique({ where: { id: companyId } });
    if (!company) {
      res.status(404).json({ detail: 'Perusahaan tidak ditemukan.' });
      return;
    }

    if (isCompanyTenant(roles) && !isSuperAdmin(roles) && company.tenant_id !== user.tenant_id) {
      res.status(403).json({ detail: 'Anda hanya dapat mencadangkan perusahaan di dalam tenant Anda.' });
      return;
    }
    if (!isSuperAdmin(roles) && !isCompanyTenant(roles) && user.company_id !== company.id) {
      res.status(403).json({ detail: 'Anda hanya dapat mencadangkan perusahaan yang ditugaskan kepada Anda.' });
      return;
    }

    const tables = await prisma.$queryRawUnsafe<Array<{ table_name: string }>>(`
      SELECT DISTINCT c.table_name
      FROM information_schema.columns c
      JOIN information_schema.tables t
        ON t.table_schema = c.table_schema AND t.table_name = c.table_name
      WHERE c.table_schema = 'public'
        AND t.table_type = 'BASE TABLE'
        AND c.column_name = 'company_id'
        AND c.table_name <> 'core_company'
      ORDER BY c.table_name ASC
    `);

    const data: Record<string, unknown[]> = {};
    let totalRecords = 0;

    for (const { table_name } of tables) {
      if (!/^[a-zA-Z0-9_]+$/.test(table_name)) continue;
      try {
        const rows = await prisma.$queryRawUnsafe<unknown[]>(
          `SELECT * FROM "public"."${table_name}" WHERE "company_id" = $1`,
          companyId,
        );
        if (rows.length > 0) {
          data[table_name] = rows;
          totalRecords += rows.length;
        }
      } catch {
        // Lewati tabel yang tidak kompatibel
      }
    }

    const safeCode = (company.company_code || company.id).replace(/[^a-zA-Z0-9_-]/g, '_');
    const dateTag = new Date().toISOString().slice(0, 10);
    const payload = {
      backup_version: '1.0',
      exported_at: new Date().toISOString(),
      exported_by: { id: user.id, email: user.email },
      company,
      summary: {
        tables_with_data: Object.keys(data).length,
        total_records: totalRecords,
      },
      data,
    };

    const jsonString = JSON.stringify(
      payload,
      (_key, value) => (typeof value === 'bigint' ? value.toString() : value),
      2,
    );

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="backup-${safeCode}-${dateTag}.json"`);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(jsonString);
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE route handler: `/companies/:id`.
 * Safely removes a company and its dependent company-scoped records inside a single
 * PostgreSQL transaction so Super Admin can delete sandbox/unused companies cleanly
 * without hitting P2003 foreign key constraint errors.
 */
coreRouter.delete('/companies/:id', authenticate, requireSuperuser, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = String(req.params.id || '').trim();
    if (!companyId) {
      res.status(400).json({ detail: 'ID perusahaan wajib diisi.' });
      return;
    }

    const existing = await prisma.core_company.findUnique({
      where: { id: companyId },
      select: { id: true, legal_name: true, company_code: true },
    });
    if (!existing) {
      res.status(404).json({ detail: 'Perusahaan tidak ditemukan.' });
      return;
    }

    await prisma.$transaction(async (tx) => {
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
        ) refs
      `);

      // 2. Kumpulkan seluruh FK antar tabel di schema public agar tabel cucu (tanpa company_id) ikut dibersihkan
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

      const safeIdent = (s: string) => /^[a-zA-Z0-9_]+$/.test(s);
      const remaining = new Map<string, { table_name: string; column_name: string }>();
      for (const ref of directRefs) {
        if (safeIdent(ref.table_name) && safeIdent(ref.column_name)) {
          remaining.set(`${ref.table_name}.${ref.column_name}`, ref);
        }
      }

      // 3. Hapus tabel cucu yang mereferensikan tabel induk ber-company_id, lalu hapus tabel induk secara multi-pass
      for (let pass = 0; pass < 6 && remaining.size > 0; pass += 1) {
        let progressed = false;
        for (const [key, ref] of Array.from(remaining.entries())) {
          // Bersihkan dulu tabel cucu (jika ada) yang menunjuk ke ref.table_name
          const childFks = allFks.filter(
            (fk) =>
              fk.parent_table === ref.table_name &&
              fk.child_table !== ref.table_name &&
              safeIdent(fk.child_table) &&
              safeIdent(fk.child_col) &&
              safeIdent(fk.parent_col),
          );
          for (const fk of childFks) {
            const spChild = `sp_c_${pass}_${fk.child_table}_${fk.child_col}`.slice(0, 60);
            try {
              await tx.$executeRawUnsafe(`SAVEPOINT "${spChild}"`);
              await tx.$executeRawUnsafe(
                `DELETE FROM "public"."${fk.child_table}"
                 WHERE "${fk.child_col}" IN (
                   SELECT "${fk.parent_col}" FROM "public"."${ref.table_name}" WHERE "${ref.column_name}" = $1
                 )`,
                companyId,
              );
              await tx.$executeRawUnsafe(`RELEASE SAVEPOINT "${spChild}"`);
            } catch {
              await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT "${spChild}"`);
            }
          }

          const sp = `sp_d_${pass}_${ref.table_name}_${ref.column_name}`.slice(0, 60);
          try {
            await tx.$executeRawUnsafe(`SAVEPOINT "${sp}"`);
            await tx.$executeRawUnsafe(
              `DELETE FROM "public"."${ref.table_name}" WHERE "${ref.column_name}" = $1`,
              companyId,
            );
            await tx.$executeRawUnsafe(`RELEASE SAVEPOINT "${sp}"`);
            remaining.delete(key);
            progressed = true;
          } catch {
            await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT "${sp}"`);
          }
        }
        if (!progressed) break;
      }

      await tx.core_company.delete({ where: { id: companyId } });
    });

    res.status(200).json({
      success: true,
      deleted_id: existing.id,
      company_code: existing.company_code,
      legal_name: existing.legal_name,
    });
  } catch (err) {
    next(err);
  }
});

coreRouter.use('/companies', requireFinanceOrAdminForCompanyWrite, createCrudRouter({ modelName: 'core_company', searchFields: ['company_code', 'legal_name'] }));
coreRouter.use('/tenants', requireSuperAdminForWrite, createCrudRouter({ modelName: 'core_tenant', searchFields: ['code', 'name'] }));
coreRouter.use('/organizations', requireAdminForWrite, createCrudRouter({ modelName: 'core_organization', searchFields: ['organization_code', 'organization_name'] }));
coreRouter.use('/documents', createCrudRouter({ modelName: 'core_business_document', searchFields: ['document_number', 'document_type'] }));
coreRouter.use('/document-links', createCrudRouter({ modelName: 'core_document_link' }));
coreRouter.use('/workflow-instances', createCrudRouter({ modelName: 'core_workflow_instance' }));
coreRouter.use('/workflow-approvals', createCrudRouter({ modelName: 'core_workflow_approval' }));
coreRouter.use('/audit-events', createCrudRouter({ modelName: 'core_audit_event', searchFields: ['endpoint', 'method'] }));
coreRouter.use('/notifications', createCrudRouter({ modelName: 'core_notification' }));
coreRouter.use('/notification-recipients', createCrudRouter({ modelName: 'core_notification_recipient' }));
coreRouter.use('/quick-actions', createCrudRouter({ modelName: 'core_quick_action' }));
coreRouter.use('/files', createCrudRouter({ modelName: 'core_file' }));
coreRouter.use('/document-attachments', createCrudRouter({ modelName: 'core_document_attachment' }));
coreRouter.use('/document-templates', createCrudRouter({ modelName: 'core_document_template' }));
coreRouter.use('/document-template-versions', createCrudRouter({ modelName: 'core_document_template_version' }));
coreRouter.use('/document-template-fields', createCrudRouter({ modelName: 'core_document_template_field' }));
coreRouter.use('/generated-documents', createCrudRouter({ modelName: 'core_generated_document' }));
coreRouter.use('/document-signatures', createCrudRouter({ modelName: 'core_document_signature' }));
coreRouter.use('/team-contacts', createCrudRouter({ modelName: 'core_team_contact', searchFields: ['full_name', 'email', 'phone'] }));
