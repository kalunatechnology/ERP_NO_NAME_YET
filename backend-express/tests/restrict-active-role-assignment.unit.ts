import assert from 'node:assert/strict';
import { RoleCode } from '../src/types/roles';
import { restrictActiveRoleMutations } from '../src/middlewares/rbac.middleware';

function invoke(middleware: any, user: Record<string, unknown>, moduleAccess: Record<string, unknown>, method = 'POST') {
  return new Promise<unknown>((resolve) => {
    middleware(
      { user, moduleAccess, method, originalUrl: '/api/v1/projects/boards', path: '/api/v1/projects/boards' },
      {},
      (error?: unknown) => resolve(error ?? null),
    );
  });
}

async function main() {
  const guard = restrictActiveRoleMutations({
    restrictedRoles: [RoleCode.DIRECTOR],
    message: 'Role Director memiliki akses preview seluruh proyek.',
  });
  const assignmentAccess = {
    moduleCode: 'PROJECTS',
    accessMode: 'ASSIGNMENT',
    allowRead: true,
    allowWrite: true,
  };

  const denied = await invoke(guard, {
    id: 'director-a',
    roles: [RoleCode.DIRECTOR],
    active_role_code: RoleCode.DIRECTOR,
  }, assignmentAccess);
  assert.match(String(denied), /akses preview/i);

  const deniedExternalAlias = await invoke(guard, {
    id: 'director-alias',
    roles: ['ROLE-DIRECTOR'],
    active_role_code: 'ROLE-DIRECTOR',
  }, assignmentAccess);
  assert.match(String(deniedExternalAlias), /akses preview/i);

  assert.equal(await invoke(guard, {
    id: 'pm-a',
    roles: [RoleCode.PROJECT_MANAGER],
    active_role_code: RoleCode.PROJECT_MANAGER,
  }, assignmentAccess), null);

  assert.equal(await invoke(guard, {
    id: 'director-a',
    roles: [RoleCode.DIRECTOR],
    active_role_code: RoleCode.DIRECTOR,
  }, assignmentAccess, 'GET'), null);

  console.log('assignment-scoped active-role mutation checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
