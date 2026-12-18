import assert from 'node:assert/strict';
import { computeDeletionAuditHash } from '../src/modules/deletion/central-deletion.service';
import { enforceSuperAdminReadOnly } from '../src/middlewares/rbac.middleware';
import { RoleCode } from '../src/types/roles';

function runMiddleware(method: string, path: string, roles: string[]): Error | null {
  let caught: Error | null = null;
  const req: any = { method, path, user: { id: 'u1', roles } };
  enforceSuperAdminReadOnly(req, {} as any, (err?: any) => {
    if (err) caught = err;
  });
  return caught;
}

// 1. Immutable audit hash must be deterministic and tamper-evident (64-char SHA-256)
const base = {
  id: 'audit-1',
  channel: 'ADMIN' as const,
  actorId: 'admin-1',
  resourceType: 'COMPANY',
  resourceId: 'comp-1',
  deleteMode: 'HARD' as const,
  status: 'COMPLETED',
  reason: 'Cleanup QA sandbox entity',
  timestamp: '2026-12-18T00:00:00.000Z',
};
const h1 = computeDeletionAuditHash(base);
const h2 = computeDeletionAuditHash({ ...base });
const hTampered = computeDeletionAuditHash({ ...base, reason: 'Tampered reason' });
assert.equal(h1.length, 64, 'Audit hash must be 64-char SHA-256');
assert.equal(h1, h2, 'Audit hash must be deterministic');
assert.notEqual(h1, hTampered, 'Audit hash must detect tampering');

// 2. Super Admin allowed on dedicated /admin/deletions & /governance channels
assert.equal(runMiddleware('POST', '/admin/deletions/companies/comp-1', [RoleCode.SUPER_ADMIN]), null);
assert.equal(runMiddleware('PUT', '/governance/website-state', [RoleCode.SUPER_ADMIN]), null);

// 3. Super Admin STILL blocked from operational module mutation routes (no authorization bypass)
const opErr = runMiddleware('DELETE', '/projects/projects/proj-1', [RoleCode.SUPER_ADMIN]);
assert.ok(opErr, 'Super Admin must remain blocked on operational module DELETE routes');

console.log('PASS: secure-deletion.unit.ts (immutable hash + route separation + no bypass)');
