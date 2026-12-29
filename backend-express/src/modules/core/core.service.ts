/**
 * File: backend-express/src/modules/core/core.service.ts
 *
 * Purpose: Implements domain service responsibilities for the core domain.
 * Responsibility: Defines the executable contracts in this file and connects them to their callers without owning unrelated domain behavior.
 * Integration: Used through static imports, Express/Next framework discovery, or an explicit npm/script entry point as applicable.
 * Dependencies and side effects: See each documented function; database, browser storage, network, and response mutations are called out where present.
 */
import prisma from '../../config/database';
import { NotFoundError, ValidationError } from '../../utils/errors';
import { toExternalRoleCode } from '../../types/roles';
import { RoleCode } from '@prisma/client';
import { notificationCutoff } from './notification-maintenance.service';

// Defaults are installed once when a company first activates Marbot. Existing
// explicit role grants (including denials) are never overwritten.
const MARBOT_ROLE_READS: Partial<Record<RoleCode, string[]>> = {
  DIRECTOR: ['READ_PROJECT', 'READ_TASK', 'READ_FINANCE_SUMMARY', 'READ_TICKET'],
  OPERATIONAL_MANAGER: ['READ_PROJECT', 'READ_TASK'],
  PROJECT_MANAGER: ['READ_PROJECT', 'READ_TASK'],
  SUPERVISOR: ['READ_PROJECT', 'READ_TASK'],
  STAFF: ['READ_PROJECT', 'READ_TASK'],
  FINANCE: ['READ_PROJECT', 'READ_FINANCE_SUMMARY'],
  CRM_LEAD: ['READ_TICKET'],
  SALES: ['READ_TICKET'],
};
const MARBOT_PERMISSIONS: Record<string, { module: string; resource: string }> = {
  USE_MARBOT: { module: 'MARBOT', resource: 'assistant' },
  READ_PROJECT: { module: 'PROJECTS', resource: 'project' },
  READ_TASK: { module: 'PROJECTS', resource: 'task' },
  READ_FINANCE_SUMMARY: { module: 'FINANCE', resource: 'finance_summary' },
  READ_TICKET: { module: 'CRM', resource: 'service_case' },
};

export class CoreService {
  static async getAppNotifications(userId: string, companyId: string | null, cursor?: string) {
    const scope = { recipient_id: userId, company_id: companyId, created_at: { gt: notificationCutoff() } };
    let boundary;
    if (cursor) {
      boundary = await prisma.core_app_notification.findFirst({ where: { ...scope, id: cursor }, select: { id: true, created_at: true } });
      if (!boundary) throw new ValidationError('Halaman notifikasi sudah kedaluwarsa. Segarkan daftar notifikasi.');
    }
    const rows = await prisma.core_app_notification.findMany({
      where: { ...scope, ...(boundary ? { AND: [{ OR: [{ created_at: { lt: boundary.created_at } }, { created_at: boundary.created_at, id: { lt: boundary.id } }] }] } : {}) },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }], take: 51,
    });
    const results = rows.slice(0, 50);
    return { results, next_cursor: rows.length > 50 ? results[results.length - 1].id : null, retention_days: 3 };
  }
/**
 * getSidebarFeed implements a named method within this file's domain service boundary.
 *
 * Input/output: Uses the typed parameters in the signature and returns the value or Promise produced by the implementation.
 * Dependencies: Calls only the imported services/utilities and local helpers referenced in its body.
 * Data/side effects: Reads or mutates Prisma model(s) `core_app_notification`, `core_activity_feed`, `iam_user`; transaction boundaries are exactly those visible in the body.
 * Failure behavior: Validation, authorization, persistence, or dependency errors are returned/thrown according to the existing caller contract.
 */
  static async getSidebarFeed(userId: string, companyId: string | null) {
    // A company-less super admin session has no single tenant context. Returning
    // an empty company stream prevents accidental aggregation across companies.
    const [notifications, memberships, activities] = await Promise.all([
      prisma.core_app_notification.findMany({
        where: {
          recipient_id: userId,
          created_at: { gt: notificationCutoff() },
          ...(companyId ? { company_id: companyId } : { company_id: null }),
        },
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        take: 10,
      }),
      companyId ? prisma.iam_user_company_membership.findMany({
          where: { company_id: companyId, status: 'ACTIVE' },
          select: { user_id: true },
        }) : Promise.resolve([]),
      companyId ? prisma.core_activity_feed.findMany({
        where: { company_id: companyId },
        orderBy: { created_at: 'desc' },
        take: 15,
      }) : Promise.resolve([]),
    ]);
    const companyUserIds = memberships.map((membership) => membership.user_id);
    const actorIds = [
      ...notifications.map((n) => n.actor_id).filter((id): id is string => Boolean(id)),
      ...activities.map((a) => a.actor_id).filter((id): id is string => Boolean(id)),
    ];
    const allowedActorIds = companyId
      ? actorIds.filter((id) => companyUserIds.includes(id))
      : actorIds.filter((id) => id === userId);

    const [contactUsers, actors] = companyId
      ? await Promise.all([
          prisma.iam_user.findMany({
            where: {
              id: { in: companyUserIds.filter((id) => id !== userId) },
              is_active: true,
            },
            select: {
              id: true,
              email: true,
              full_name: true,
              username: true,
              status: true,
              is_active: true,
              active_role_id: true,
            },
            // A stable human-readable order prevents team members from being
            // arbitrarily hidden behind UUID ordering in the sidebar.
            orderBy: { full_name: 'asc' },
            take: 20,
          }),
          prisma.iam_user.findMany({
            where: { id: { in: allowedActorIds } },
            select: { id: true, full_name: true, username: true, email: true },
          }),
        ])
      : [[], await prisma.iam_user.findMany({
          where: { id: { in: allowedActorIds } },
          select: { id: true, full_name: true, username: true, email: true },
        })];

    const contactIds = contactUsers.map((contact) => contact.id);
    const roleAssignments = companyId && contactIds.length > 0
      ? await prisma.iam_user_role.findMany({
          where: { company_id: companyId, user_id: { in: contactIds } },
          select: { user_id: true, role_id: true },
        })
      : [];
    const roleIds = Array.from(new Set(roleAssignments.map((assignment) => assignment.role_id).filter((id): id is string => Boolean(id))));
    const roles = roleIds.length > 0
      ? await prisma.iam_role.findMany({
          where: { id: { in: roleIds } },
          select: { id: true, role_code: true, role_name: true },
        })
      : [];
    const roleMap = new Map(roles.map((role) => [role.id, role]));
    const assignmentsByUser = new Map<string, string[]>();
    for (const assignment of roleAssignments) {
      if (!assignment.user_id || !assignment.role_id) continue;
      const current = assignmentsByUser.get(assignment.user_id) ?? [];
      current.push(assignment.role_id);
      assignmentsByUser.set(assignment.user_id, current);
    }
    const contacts = contactUsers.map((contact) => {
      const assignedRoleIds = assignmentsByUser.get(contact.id) ?? [];
      const selectedRoleId = contact.active_role_id && assignedRoleIds.includes(contact.active_role_id)
        ? contact.active_role_id
        : assignedRoleIds[0];
      const selectedRole = selectedRoleId ? roleMap.get(selectedRoleId) : undefined;
      return {
        id: contact.id,
        email: contact.email,
        full_name: contact.full_name,
        username: contact.username,
        status: contact.status,
        is_active: contact.is_active,
        role_code: selectedRole ? toExternalRoleCode(selectedRole.role_code) : null,
        role_name: selectedRole?.role_name ?? null,
      };
    });

    const actorMap = new Map(actors.map((a) => [a.id, a]));

    const serializedNotifications = notifications.map((n) => ({
      ...n,
      actor: n.actor_id ? actorMap.get(n.actor_id) ?? null : null,
    }));

    const serializedActivities = activities.map((a) => ({
      ...a,
      actor: a.actor_id ? actorMap.get(a.actor_id) ?? null : null,
    }));

    return {
      notifications: serializedNotifications,
      activities: serializedActivities,
      contacts,
    };
  }

/**
 * markNotificationsRead implements a named method within this file's domain service boundary.
 *
 * Input/output: Uses the typed parameters in the signature and returns the value or Promise produced by the implementation.
 * Dependencies: Calls only the imported services/utilities and local helpers referenced in its body.
 * Data/side effects: Reads or mutates Prisma model(s) `core_app_notification`; transaction boundaries are exactly those visible in the body.
 * Failure behavior: Validation, authorization, persistence, or dependency errors are returned/thrown according to the existing caller contract.
 */
  static async markNotificationsRead(userId: string, companyId: string | null) {
    await prisma.core_app_notification.updateMany({
      where: { recipient_id: userId, company_id: companyId, is_read: false },
      data: { is_read: true, read_at: new Date() },
    });
    return { status: 'all notifications marked as read' };
  }

  // Mengambil daftar notifikasi + jumlah yang belum dibuka
  static async getNotifications(userId: string, companyId?: string | null, status: 'all' | 'unread' | 'read' = 'all') {
    const where: any = {
      recipient_id: userId,
      company_id: companyId ?? null,
    };

    if (status === 'unread') where.is_read = false;
    if (status === 'read') where.is_read = true;

    const [items, unreadCount] = await Promise.all([
      prisma.core_app_notification.findMany({
        where,
        orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
        take: 50,
      }),
      prisma.core_app_notification.count({
        where: {
          recipient_id: userId,
          company_id: companyId ?? null,
          is_read: false,
        },
      }),
    ]);

    return { items, unreadCount };
  }

  // Menandai 1 notifikasi sudah dibuka saat diklik
  static async markAsRead(notificationId: string, userId: string, companyId: string | null) {
    const result = await prisma.core_app_notification.updateMany({
      where: { id: notificationId, recipient_id: userId, company_id: companyId },
      data: { is_read: true, read_at: new Date() },
    });
    if (result.count === 0) throw new NotFoundError('Notification');
    return result;
  }

  // Menandai semua notifikasi sudah dibuka
  static async markAllAsRead(userId: string, companyId?: string | null) {
    return prisma.core_app_notification.updateMany({
      where: {
        recipient_id: userId,
        company_id: companyId ?? null,
        is_read: false,
      },
      data: { is_read: true, read_at: new Date() },
    });
  }

/**
 * getRecentItems implements a named method within this file's domain service boundary.
 *
 * Input/output: Uses the typed parameters in the signature and returns the value or Promise produced by the implementation.
 * Dependencies: Calls only the imported services/utilities and local helpers referenced in its body.
 * Data/side effects: Reads or mutates Prisma model(s) `core_user_recent_item`; transaction boundaries are exactly those visible in the body.
 * Failure behavior: Validation, authorization, persistence, or dependency errors are returned/thrown according to the existing caller contract.
 */
  static async getRecentItems(userId: string, companyId: string | null) {
    return prisma.core_user_recent_item.findMany({
      where: { user_id: userId, ...(companyId ? { company_id: companyId } : { company_id: null }) },
      orderBy: { last_accessed_at: 'desc' },
      take: 10,
    });
  }

/**
 * trackRecentItem implements this operation using the typed arguments declared in its signature.
 *
 * @param input - Parameters declared by the function/method.
 * @returns The synchronous result or Promise produced below.
 * Database/side effects: uses `core_user_recent_item`, `iam_company_module_access`; transaction scope is exactly the coded scope.
 */
  static async trackRecentItem(
    userId: string,
    data: { item_type: string; object_id: string; title: string; target_url: string },
    tenantId: string | null,
    companyId: string | null,
  ) {
    const existing = await prisma.core_user_recent_item.findFirst({
      where: { user_id: userId, object_id: data.object_id, ...(companyId ? { company_id: companyId } : { company_id: null }) },
    });

    if (existing) {
      return prisma.core_user_recent_item.update({
        where: { id: existing.id },
        data: {
          item_type: data.item_type,
          title: data.title,
          target_url: data.target_url,
          last_accessed_at: new Date(),
          updated_at: new Date(),
        },
      });
    }

    return prisma.core_user_recent_item.create({
      data: {
        id: crypto.randomUUID(),
        tenant_id: tenantId,
        company_id: companyId,
        created_by_id: userId,
        user_id: userId,
        item_type: data.item_type,
        object_id: data.object_id,
        title: data.title,
        target_url: data.target_url,
        last_accessed_at: new Date(),
        created_at: new Date(),
        updated_at: new Date(),
      },
    });
  }

  static readonly ALL_MODULE_CODES = [
    'CORE',
    'FINANCE',
    'PROJECTS',
    'CRM',
    'INVENTORY',
    'HRMS',
    'MARBOT',
    'REQUESTS',
    'SALES',
    'PROCUREMENT',
    'MANUFACTURING',
    'QUALITY',
    'ASSETS',
    'SERVICE',
    'LOGISTICS',
    'ANALYTICS',
    'IMPLEMENTATION',
    'REPORTING',
  ];

/**
 * getCompanyModules implements a named method within this file's domain service boundary.
 *
 * Input/output: Uses the typed parameters in the signature and returns the value or Promise produced by the implementation.
 * Dependencies: Calls only the imported services/utilities and local helpers referenced in its body.
 * Data/side effects: Reads or mutates Prisma model(s) `iam_company_module_access`, `core_company`; transaction boundaries are exactly those visible in the body.
 * Failure behavior: Validation, authorization, persistence, or dependency errors are returned/thrown according to the existing caller contract.
 */
  static async getCompanyModules(companyId: string) {
    const records = await prisma.iam_company_module_access.findMany({
      where: { company_id: companyId },
    });
    const recordMap = new Map(records.map((r) => [r.module_code.toUpperCase(), r]));

    return this.ALL_MODULE_CODES.map((code) => {
      const existing = recordMap.get(code);
      return {
        module_code: code,
        company_id: companyId,
        enabled: existing?.enabled ?? false,
        allow_read: existing?.allow_read ?? false,
        allow_write: existing?.allow_write ?? false,
        source: existing?.source ?? 'MANUAL',
        effective_from: existing?.effective_from ?? null,
        effective_until: existing?.effective_until ?? null,
        updated_at: existing?.updated_at ?? null,
      };
    });
  }

/**
 * setCompanyModuleAccess implements this operation using the typed arguments declared in its signature.
 *
 * @param input - Parameters declared by the function/method.
 * @returns The synchronous result or Promise produced below.
 * Database/side effects: uses `core_company`, `iam_company_module_access`; transaction scope is exactly the coded scope.
 */
  /**
   * Validates MarBot connection for a tenant by checking the database (marbot_tenant_config)
   * first, and falling back to the legacy MARBOT_TENANT_CONFIG_JSON env var.
   */
  static async resolveAndValidateMarbotConfig(tenantId: string, tx: any) {
    let config: {
      externalTenantId: string;
      chatbotUrl: string;
      chatbotApiKey: string;
      inboundContextSecret: string;
      outboundToolSecret: string;
    } | null = null;

    // 1. Try DB first
    try {
      const dbRow = await tx.marbot_tenant_config.findUnique({
        where: { tenant_id: tenantId },
        select: {
          external_tenant_id: true,
          chatbot_url: true,
          chatbot_api_key: true,
          inbound_context_secret: true,
          outbound_tool_secret: true,
          sync_status: true,
        },
      });

      if (
        dbRow &&
        (!dbRow.sync_status || dbRow.sync_status === 'ACTIVE') &&
        dbRow.external_tenant_id &&
        dbRow.chatbot_url &&
        dbRow.chatbot_api_key &&
        dbRow.inbound_context_secret &&
        dbRow.outbound_tool_secret
      ) {
        config = {
          externalTenantId: dbRow.external_tenant_id,
          chatbotUrl: dbRow.chatbot_url,
          chatbotApiKey: dbRow.chatbot_api_key,
          inboundContextSecret: dbRow.inbound_context_secret,
          outboundToolSecret: dbRow.outbound_tool_secret,
        };
      }
    } catch {
      // If table query fails, continue to fallback
    }

    // 2. Fallback to env var
    if (!config) {
      try {
        const envMap = JSON.parse(process.env.MARBOT_TENANT_CONFIG_JSON || '{}');
        const envConf = envMap[tenantId];
        if (envConf) {
          config = envConf;
        }
      } catch { /* reject below */ }
    }

    if (!config?.externalTenantId || !config?.chatbotUrl || !config?.chatbotApiKey ||
        !config?.inboundContextSecret || !config?.outboundToolSecret) {
      throw new ValidationError('Koneksi Marka Plus untuk tenant ini belum dikonfigurasi di dashboard Super Admin atau server ERP.');
    }

    const tenant = await tx.core_tenant.findUnique({ where: { id: tenantId }, select: { code: true } });
    if (!tenant || config.externalTenantId !== tenant.code) {
      throw new ValidationError('ID tenant eksternal Marka Plus tidak cocok dengan kode tenant ERP.');
    }
    if (config.inboundContextSecret === config.outboundToolSecret) {
      throw new ValidationError('Kunci konteks dan kunci tool Marka Plus harus berbeda.');
    }
    let url: URL;
    try { url = new URL(config.chatbotUrl); } catch { throw new ValidationError('URL chatbot Marka Plus tidak valid.'); }
    if (url.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && url.hostname === 'localhost')) {
      throw new ValidationError('Koneksi chatbot Marka Plus harus menggunakan HTTPS.');
    }
    try { await tx.marbot_request.count(); } catch {
      throw new ValidationError('Migrasi audit Marka Plus belum diterapkan pada database ERP.');
    }
  }

  static async setCompanyModuleAccess(
    companyId: string,
    moduleCode: string,
    data: {
      enabled?: boolean;
      allow_read?: boolean;
      allow_write?: boolean;
      tenantId?: string;
      enabledById?: string;
    },
  ) {
    const cleanCode = moduleCode.trim().toUpperCase();
    if (!this.ALL_MODULE_CODES.includes(cleanCode)) {
      throw new ValidationError(`Module ${cleanCode} tidak terdaftar dalam katalog sistem.`);
    }
    const company = await prisma.core_company.findUnique({
      where: { id: companyId },
      select: { id: true, tenant_id: true },
    });
    if (!company) {
      throw new Error('Company tidak ditemukan.');
    }

    const tenantId = company.tenant_id;
    if (!tenantId) throw new ValidationError('Company tidak memiliki tenant yang valid.');

    return prisma.$transaction(async (tx) => {
      const previous = await tx.iam_company_module_access.findUnique({
        where: { company_id_module_code: { company_id: companyId, module_code: cleanCode } },
        select: { enabled: true, allow_read: true, allow_write: true },
      });
      const enabled = data.enabled ?? previous?.enabled ?? false;
      const allowRead = data.allow_read ?? previous?.allow_read ?? enabled;
      const allowWrite = cleanCode === 'MARBOT' ? false : data.allow_write ?? previous?.allow_write ?? enabled;
      if (cleanCode === 'MARBOT' && enabled) {
        await this.resolveAndValidateMarbotConfig(tenantId, tx);
      }
      const result = await tx.iam_company_module_access.upsert({
      where: {
        company_id_module_code: {
          company_id: companyId,
          module_code: cleanCode,
        },
      },
      update: {
        enabled,
        allow_read: allowRead,
        allow_write: allowWrite,
        ...(data.enabledById ? { enabled_by_id: data.enabledById } : {}),
      },
      create: {
        id: crypto.randomUUID(),
        tenant_id: tenantId,
        company_id: companyId,
        module_code: cleanCode,
        enabled,
        allow_read: allowRead,
        allow_write: allowWrite,
        enabled_by_id: data.enabledById ?? null,
      },
    });
      await this.syncModuleLifecycleForCompany(tx, {
        companyId,
        tenantId,
        moduleCode: cleanCode,
        enabled,
        actorId: data.enabledById,
      });
      if (cleanCode === 'MARBOT' && enabled && !previous?.enabled) {
        const roles = await tx.iam_role.findMany({ where: {
          tenant_id: tenantId, OR: [{ company_id: null }, { company_id: companyId }],
          role_code: { in: Object.keys(MARBOT_ROLE_READS) as RoleCode[] },
        }, select: { id: true, role_code: true } });
        const permissionByCode = new Map<string, string>();
        for (const [code, details] of Object.entries(MARBOT_PERMISSIONS)) {
          const permission = await tx.iam_permission.upsert({
            where: { permission_code: code },
            create: { id: crypto.randomUUID(), permission_code: code, module_code: details.module, resource_name: details.resource, action_name: code === 'USE_MARBOT' ? 'USE' : 'READ' },
            update: {},
            select: { id: true },
          });
          permissionByCode.set(code, permission.id);
        }
        // Collect all permissionIds to check in bulk, then create only missing ones
        const allRolePermChecks = roles.flatMap(role =>
          ['USE_MARBOT', ...(MARBOT_ROLE_READS[role.role_code] || [])].map(code => ({
            role, code, permissionId: permissionByCode.get(code)!,
          }))
        );
        const existingRolePerms = await tx.iam_role_permission.findMany({
          where: {
            tenant_id: tenantId,
            company_id: companyId,
            role_id: { in: [...new Set(allRolePermChecks.map(r => r.role.id))] },
            permission_id: { in: [...new Set(allRolePermChecks.map(r => r.permissionId))] },
          },
          select: { role_id: true, permission_id: true },
        });
        const existingSet = new Set(existingRolePerms.map(e => `${e.role_id}:${e.permission_id}`));
        const toCreate = allRolePermChecks.filter(({ role, permissionId }) =>
          !existingSet.has(`${role.id}:${permissionId}`)
        );
        if (toCreate.length > 0) {
          await tx.iam_role_permission.createMany({
            data: toCreate.map(({ role, permissionId }) => ({
              id: crypto.randomUUID(),
              tenant_id: tenantId,
              company_id: companyId,
              role_id: role.id,
              permission_id: permissionId,
              allowed: true,
            })),
            skipDuplicates: true,
          });
        }
      }
      return result;
    }, { timeout: 30000 });
  }

  /**
   * Bulk updates company module entitlements in one atomic transaction.
   */
  static async setCompanyModulesBulk(
    companyId: string,
    modules: Array<{ module_code: string; enabled: boolean; allow_read?: boolean; allow_write?: boolean }>,
    enabledById?: string,
  ) {
    if (!Array.isArray(modules) || modules.length === 0) {
      throw new ValidationError('Minimal satu konfigurasi modul wajib dikirim.');
    }
    const normalizedModules = modules.map((item) => {
      if (!item || typeof item.module_code !== 'string' || typeof item.enabled !== 'boolean') {
        throw new ValidationError('Setiap modul wajib memiliki module_code dan enabled bertipe boolean.');
      }
      const moduleCode = item.module_code.trim().toUpperCase();
      if (!this.ALL_MODULE_CODES.includes(moduleCode)) {
        throw new ValidationError(`Module ${moduleCode || '(kosong)'} tidak terdaftar dalam katalog sistem.`);
      }
      if (item.allow_read !== undefined && typeof item.allow_read !== 'boolean') {
        throw new ValidationError(`allow_read untuk ${moduleCode} wajib bertipe boolean.`);
      }
      if (item.allow_write !== undefined && typeof item.allow_write !== 'boolean') {
        throw new ValidationError(`allow_write untuk ${moduleCode} wajib bertipe boolean.`);
      }
      return { ...item, module_code: moduleCode };
    });
    const uniqueCodes = new Set(normalizedModules.map((item) => item.module_code));
    if (uniqueCodes.size !== normalizedModules.length) {
      throw new ValidationError('Payload modul tidak boleh berisi module_code duplikat.');
    }

    const company = await prisma.core_company.findUnique({
      where: { id: companyId },
      select: { id: true, tenant_id: true },
    });
    if (!company) {
      throw new ValidationError('Company tidak ditemukan.');
    }
    const tenantId = company.tenant_id;
    if (!tenantId) throw new ValidationError('Company tidak memiliki tenant yang valid.');

    // If any includes MARBOT with enabled=true, validate config
    const marbotModule = normalizedModules.find((m) => m.module_code === 'MARBOT' && m.enabled);
    if (marbotModule) {
      await this.resolveAndValidateMarbotConfig(tenantId, prisma);
    }

    return prisma.$transaction(async (tx) => {
      const results = [];
      for (const item of normalizedModules) {
        const cleanCode = item.module_code;
        const enabled = item.enabled;
        const allowRead = item.allow_read ?? enabled;
        const allowWrite = cleanCode === 'MARBOT' ? false : (item.allow_write ?? enabled);

        const upserted = await tx.iam_company_module_access.upsert({
          where: {
            company_id_module_code: {
              company_id: companyId,
              module_code: cleanCode,
            },
          },
          update: {
            enabled,
            allow_read: allowRead,
            allow_write: allowWrite,
            ...(enabledById ? { enabled_by_id: enabledById } : {}),
          },
          create: {
            id: crypto.randomUUID(),
            tenant_id: tenantId,
            company_id: companyId,
            module_code: cleanCode,
            enabled,
            allow_read: allowRead,
            allow_write: allowWrite,
            enabled_by_id: enabledById ?? null,
          },
        });
        results.push(upserted);
        await this.syncModuleLifecycleForCompany(tx, {
          companyId,
          tenantId,
          moduleCode: cleanCode,
          enabled,
          actorId: enabledById,
        });
      }
      return results;
    }, { timeout: 30000 });
  }

  /**
   * Menjaga konsistensi akses user saat modul company diaktifkan/dinonaktifkan:
   * - Saat modul dinonaktifkan: otomatis mencabut seluruh assignment leveling & module access user
   *   pada modul tersebut di company terkait (tanpa menyentuh default role enum `iam_user_role`).
   * - Saat modul HR/HRMS diaktifkan: memastikan seluruh user aktif perusahaan memiliki minimal Level 3
   *   (Self-Service: request, lembur, lembur daily & meeting) jika belum memiliki level yang lebih tinggi.
   */
  private static async syncModuleLifecycleForCompany(
    tx: any,
    params: {
      companyId: string;
      tenantId: string;
      moduleCode: string;
      enabled: boolean;
      actorId?: string;
    },
  ) {
    const { companyId, tenantId, moduleCode, enabled, actorId } = params;
    const isHrGroup = ['HR', 'HRMS', 'REQUESTS'].includes(moduleCode);
    const targetCodes = isHrGroup ? ['HR', 'HRMS', 'REQUESTS'] : [moduleCode];

    if (!enabled) {
      await tx.iam_user_module_assignment.deleteMany({
        where: {
          company_id: companyId,
          module_code: { in: targetCodes },
        },
      });
      await tx.iam_user_module_access.deleteMany({
        where: {
          company_id: companyId,
          module_code: { in: targetCodes },
        },
      });
      await tx.iam_user_permission_override.deleteMany({
        where: {
          company_id: companyId,
          module_code: { in: targetCodes },
        },
      });
      return;
    }

    if (isHrGroup) {
      const memberships = await tx.iam_user_company_membership.findMany({
        where: { company_id: companyId, status: 'ACTIVE' },
        select: { user_id: true },
      });
      const activeUserIds: string[] = Array.from(
        new Set(memberships.map((m: any) => String(m.user_id)).filter(Boolean)),
      );
      if (!activeUserIds.length) return;

      const existingAssignments = await tx.iam_user_module_assignment.findMany({
        where: {
          company_id: companyId,
          module_code: { in: targetCodes },
        },
        select: { id: true, user_id: true, module_code: true, status: true },
      });
      const activeUsers = new Set(
        existingAssignments
          .filter((a: any) => String(a.status || '').toUpperCase() === 'ACTIVE')
          .map((a: any) => String(a.user_id)),
      );
      const inactiveHrByUser = new Map<string, string>();
      for (const a of existingAssignments) {
        if (String(a.module_code || '').toUpperCase() === 'HR' && String(a.status || '').toUpperCase() !== 'ACTIVE') {
          inactiveHrByUser.set(String(a.user_id), String(a.id));
        }
      }

      for (const uid of activeUserIds) {
        if (activeUsers.has(uid)) continue;
        const inactiveId = inactiveHrByUser.get(uid);
        if (inactiveId) {
          await tx.iam_user_module_assignment.update({
            where: { id: inactiveId },
            data: {
              tier_level: 3,
              position_title: 'Staff Operasional',
              data_scope: 'OWN',
              permission_profile: 'STANDARD',
              status: 'ACTIVE',
            },
          });
        } else {
          await tx.iam_user_module_assignment.create({
            data: {
              id: crypto.randomUUID(),
              tenant_id: tenantId,
              company_id: companyId,
              user_id: uid,
              module_code: 'HR',
              tier_level: 3,
              position_title: 'Staff Operasional',
              data_scope: 'OWN',
              permission_profile: 'STANDARD',
              status: 'ACTIVE',
              created_by_id: actorId ?? null,
            },
          });
        }
      }
    }
  }

  static async listOrEnsureCurrencies() {
    const standardCurrencies = [
      { currency_code: 'IDR', currency_name: 'Indonesian Rupiah', symbol: 'Rp', decimal_places: 2 },
      { currency_code: 'USD', currency_name: 'US Dollar', symbol: '$', decimal_places: 2 },
      { currency_code: 'SGD', currency_name: 'Singapore Dollar', symbol: 'S$', decimal_places: 2 },
      { currency_code: 'EUR', currency_name: 'Euro', symbol: '€', decimal_places: 2 },
      { currency_code: 'MYR', currency_name: 'Malaysian Ringgit', symbol: 'RM', decimal_places: 2 },
    ];
    let existing = await prisma.master_currency.findMany({
      orderBy: { currency_code: 'asc' },
    });
    const existingCodes = new Set(existing.map((c) => String(c.currency_code).toUpperCase()));
    const missing = standardCurrencies.filter((c) => !existingCodes.has(c.currency_code));
    if (missing.length > 0) {
      for (const cur of missing) {
        await prisma.master_currency
          .create({
            data: { id: crypto.randomUUID(), ...cur },
          })
          .catch(() => {});
      }
      existing = await prisma.master_currency.findMany({
        orderBy: { currency_code: 'asc' },
      });
    }
    return existing;
  }

  /**
   * Bootstraps a new company entity under a tenant with initial currency,
   * module presets, and optional initial company admin assignment.
   */
  static async bootstrapCompany(
    data: {
      tenant_id: string;
      company_code: string;
      legal_name: string;
      business_category?: string;
      tax_number?: string;
      base_currency_code?: string;
      status?: string;
      module_preset?: 'ALL' | 'STANDARD' | 'MINIMAL' | 'NONE';
      initial_admin_user_id?: string;
    },
    actorId?: string,
  ) {
    if (!data || typeof data.tenant_id !== 'string' || typeof data.company_code !== 'string' || typeof data.legal_name !== 'string') {
      throw new ValidationError('tenant_id, company_code, dan legal_name wajib diisi.');
    }
    if (data.business_category !== undefined && typeof data.business_category !== 'string') {
      throw new ValidationError('business_category wajib bertipe string.');
    }
    if (data.tax_number !== undefined && typeof data.tax_number !== 'string') {
      throw new ValidationError('tax_number wajib bertipe string.');
    }
    if (data.status !== undefined && typeof data.status !== 'string') {
      throw new ValidationError('status wajib bertipe string.');
    }
    if (data.module_preset !== undefined && typeof data.module_preset !== 'string') {
      throw new ValidationError('module_preset wajib bertipe string.');
    }
    if (data.initial_admin_user_id !== undefined && typeof data.initial_admin_user_id !== 'string') {
      throw new ValidationError('initial_admin_user_id wajib bertipe string.');
    }
    const cleanTenantId = data.tenant_id.trim();
    if (!cleanTenantId) throw new ValidationError('tenant_id wajib diisi.');
    const cleanCode = data.company_code.trim().toUpperCase();
    const cleanLegalName = data.legal_name.trim();
    if (!cleanCode || !/^[A-Z0-9_-]+$/.test(cleanCode)) {
      throw new ValidationError('Kode perusahaan hanya boleh berupa huruf kapital, angka, garis bawah, dan tanda hubung.');
    }
    if (!cleanLegalName) throw new ValidationError('Nama legal perusahaan wajib diisi.');
    const allowedPresets = new Set(['ALL', 'STANDARD', 'MINIMAL', 'NONE']);
    if (data.module_preset && !allowedPresets.has(data.module_preset)) {
      throw new ValidationError('Preset modul tidak valid.');
    }
    const allowedStatuses = new Set(['ACTIVE', 'INACTIVE']);
    const companyStatus = (data.status || 'ACTIVE').trim().toUpperCase();
    if (!allowedStatuses.has(companyStatus)) throw new ValidationError('Status company tidak valid.');

    const tenant = await prisma.core_tenant.findUnique({
      where: { id: cleanTenantId },
    });
    if (!tenant) throw new ValidationError('Tenant tidak ditemukan.');
    if (tenant.status?.toUpperCase() !== 'ACTIVE') {
      throw new ValidationError('Company hanya dapat dibuat pada tenant yang aktif.');
    }

    const existingCompany = await prisma.core_company.findFirst({
      where: {
        company_code: cleanCode,
        tenant_id: cleanTenantId,
      },
    });
    if (existingCompany) {
      throw new ValidationError(`Kode perusahaan "${cleanCode}" sudah digunakan di tenant ini.`);
    }

    const requestedCurrencyCode = String(data.base_currency_code || 'IDR').trim().toUpperCase();
    if (!/^[A-Z]{3,6}$/.test(requestedCurrencyCode)) {
      throw new ValidationError('Kode mata uang dasar tidak valid (contoh: IDR, USD, SGD).');
    }
    const availableCurrencies = await this.listOrEnsureCurrencies();
    const selectedCurrency = availableCurrencies.find(
      (c) => String(c.currency_code).toUpperCase() === requestedCurrencyCode,
    );
    if (!selectedCurrency) {
      throw new ValidationError(`Master currency "${requestedCurrencyCode}" belum tersedia di sistem.`);
    }

    let initialAdmin: { id: string; tenant_id: string | null } | null = null;
    if (data.initial_admin_user_id) {
      initialAdmin = await prisma.iam_user.findUnique({
        where: { id: data.initial_admin_user_id },
        select: { id: true, tenant_id: true },
      });
      if (!initialAdmin) throw new ValidationError('User Company Admin awal tidak ditemukan.');
      if (initialAdmin.tenant_id !== cleanTenantId) {
        throw new ValidationError('User Company Admin awal berada di luar tenant target.');
      }
      const membership = await prisma.iam_user_company_membership.findUnique({
        where: { user_id: initialAdmin.id },
        select: { company_id: true },
      });
      if (membership) {
        throw new ValidationError('User Company Admin awal sudah terhubung ke company lain.');
      }
    }

    const companyAdminRole = data.initial_admin_user_id
      ? await prisma.iam_role.findFirst({
          where: { tenant_id: cleanTenantId, role_code: RoleCode.COMPANY_ADMIN },
        })
      : null;
    if (data.initial_admin_user_id && !companyAdminRole) {
      throw new ValidationError('Role Company Admin belum tersedia pada tenant target.');
    }

    return prisma.$transaction(async (tx) => {
      const companyId = crypto.randomUUID();
      const newCompany = await tx.core_company.create({
        data: {
          id: companyId,
          tenant_id: cleanTenantId,
          company_code: cleanCode,
          legal_name: cleanLegalName,
          business_category: data.business_category?.trim() || 'General',
          tax_number: data.tax_number?.trim() || '-',
          status: companyStatus,
          base_currency_id: selectedCurrency.id,
        },
      });

      // Module presets
      let modulesToEnable: string[] = [];
      if (data.module_preset === 'ALL') {
        modulesToEnable = this.ALL_MODULE_CODES.filter((c) => c !== 'MARBOT');
      } else if (data.module_preset === 'STANDARD') {
        modulesToEnable = ['CORE', 'FINANCE', 'PROJECTS', 'CRM', 'INVENTORY', 'HRMS'];
      } else if (data.module_preset === 'MINIMAL') {
        modulesToEnable = ['CORE', 'HRMS'];
      }

      for (const code of this.ALL_MODULE_CODES) {
        const isEnabled = modulesToEnable.includes(code);
        await tx.iam_company_module_access.create({
          data: {
            id: crypto.randomUUID(),
            tenant_id: cleanTenantId,
            company_id: newCompany.id,
            module_code: code,
            enabled: isEnabled,
            allow_read: isEnabled,
            allow_write: isEnabled,
            enabled_by_id: actorId ?? null,
          },
        });
      }

      // Initial admin assignment if user selected
      if (data.initial_admin_user_id) {
        await tx.iam_user_company_membership.create({
          data: {
            id: crypto.randomUUID(),
            user_id: data.initial_admin_user_id,
            company_id: newCompany.id,
            tenant_id: cleanTenantId,
            status: 'ACTIVE',
            created_by_id: actorId ?? null,
          },
        });

        await tx.iam_user_role.create({
          data: {
            id: crypto.randomUUID(),
            tenant_id: cleanTenantId,
            created_by_id: actorId ?? null,
            user_id: data.initial_admin_user_id,
            role_id: companyAdminRole!.id,
            company_id: newCompany.id,
          },
        });
        await tx.iam_user.update({
          where: { id: data.initial_admin_user_id },
          data: { active_role_id: companyAdminRole!.id },
        });
      }

      return newCompany;
    }, { timeout: 30000 });
  }
}
