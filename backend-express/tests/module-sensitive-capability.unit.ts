import assert from 'node:assert/strict';
import { Request, Response, NextFunction } from 'express';
import prisma from '../src/config/database';
import { requireModuleAccess } from '../src/middlewares/entitlement.middleware';
import { RoleCode } from '../src/types/roles';

async function authorize(input: {
  module: string;
  method: string;
  path: string;
  allowDelete?: boolean;
  allowApprove?: boolean;
}) {
  const req = {
    user: {
      id: 'staff-a',
      roles: [RoleCode.STAFF],
      active_role_code: RoleCode.STAFF,
      tenant_id: 'tenant-a',
      permission_overrides: [],
      module_assignments: [{
        module_code: input.module,
        status: 'ACTIVE',
        tier_level: 3,
        data_scope: 'OWN',
        allow_read: true,
        allow_write: true,
        allow_delete: input.allowDelete ?? false,
        allow_approve: input.allowApprove ?? false,
        allow_manage_users: false,
        capability_codes: [],
      }],
    },
    companyId: 'company-a',
    tenantId: 'tenant-a',
    method: input.method,
    path: input.path,
    originalUrl: `/api/v1/${input.module.toLowerCase()}${input.path}`,
  } as unknown as Request;

  let error: unknown;
  await requireModuleAccess(input.module) (req, {} as Response, ((value?: unknown) => { error = value; }) as NextFunction);
  return error;
}

async function main() {
  const db = prisma as any;
  db.iam_company_module_access.findMany = async () => [{
    module_code: 'ANALYTICS',
    enabled: true,
    allow_read: true,
    allow_write: true,
    access_mode: 'ASSIGNMENT',
  }];

  assert.ok(await authorize({ module: 'ANALYTICS', method: 'DELETE', path: '/kpis/target-a' }),
    'Staff without DELETE must be denied before the resource handler runs');
  assert.ok(await authorize({ module: 'ANALYTICS', method: 'POST', path: '/kpis/bulk-delete' }),
    'bulk-delete must require DELETE even though it uses POST');
  assert.ok(await authorize({ module: 'ANALYTICS', method: 'POST', path: '/kpis/target-a/approve' }),
    'approval actions must require APPROVE before resource lookup');
  assert.equal(await authorize({ module: 'ANALYTICS', method: 'DELETE', path: '/kpis/target-a', allowDelete: true }), undefined,
    'an explicit DELETE capability must retain delete access');
  assert.equal(await authorize({ module: 'ANALYTICS', method: 'POST', path: '/kpis/target-a/approve', allowApprove: true }), undefined,
    'an explicit APPROVE capability must retain approval access');

  console.log('PASS: module access enforces DELETE and APPROVE capabilities before protected handlers.');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
