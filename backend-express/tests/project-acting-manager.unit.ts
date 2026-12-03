import assert from 'node:assert/strict';
import { RoleCode } from '../src/types/roles';
import { ProjectsService } from '../src/modules/projects/projects.service';
import { loadUserAccessContext } from '../src/modules/accounts/access-context.service';
import { canAccessRoute } from '../../frontend-next/lib/access/module-contract';
import { getNavigationEntries } from '../../frontend-next/lib/access/navigation-contract';

const COMPANY_A = 'company-a';
const COMPANY_B = 'company-b';
const PROJECT_A = 'project-a';
const PROJECT_B = 'project-b';
const STAFF_ID = 'staff-b';

function user(id: string, role: RoleCode, roles: RoleCode[] = [role]) {
  return { id, active_role_code: role, roles, tenant_id: 'tenant-a' };
}

function fakeDb(options: { actingActive?: boolean; originalPmId?: string } = {}) {
  const actingActive = options.actingActive ?? true;
  const originalPmId = options.originalPmId ?? 'pm-a';
  return {
    project_member: {
      findMany: async ({ where }: any) => {
        if (where.company_id !== COMPANY_A || where.user_id !== STAFF_ID || !actingActive || where.project_role === 'PROJECT_MANAGER') return [];
        return [{ project_id: PROJECT_A }];
      },
      findFirst: async ({ where }: any) => {
        if (where.company_id !== COMPANY_A || where.project_id !== PROJECT_A || where.user_id !== STAFF_ID || !actingActive) return null;
        return { project_role: 'ACTING_PROJECT_MANAGER' };
      },
    },
    project_project: {
      findMany: async ({ where }: any) => {
        if (where.company_id !== COMPANY_A) return [];
        if (where.created_by_id && where.created_by_id !== originalPmId) return [];
        if (where.project_manager_id && where.project_manager_id !== originalPmId) return [];
        if (where.OR && !where.OR.some((condition: any) =>
          condition.project_manager_id === originalPmId || condition.id?.in?.includes(PROJECT_A))) return [];
        const scopedOr = where.AND?.find((condition: any) => condition?.OR)?.OR;
        if (scopedOr && !scopedOr.some((condition: any) =>
          condition.created_by_id === originalPmId || condition.project_manager_id === originalPmId ||
          condition.id?.in?.includes(PROJECT_A))) return [];
        return [{ id: PROJECT_A }];
      },
      findFirst: async ({ where }: any) => {
        const id = where.id ?? where.AND?.[0]?.id;
        const createdById = where.created_by_id
          ?? where.AND?.find((condition: any) => condition?.created_by_id)?.created_by_id;
        const scopedOr = where.AND?.find((condition: any) => condition?.OR)?.OR;
        if (where.company_id !== COMPANY_A || id !== PROJECT_A) return null;
        if (where.project_manager_id && where.project_manager_id !== originalPmId) return null;
        if (createdById && createdById !== originalPmId) return null;
        if (scopedOr && !scopedOr.some((condition: any) =>
          condition.created_by_id === originalPmId || condition.project_manager_id === originalPmId ||
          condition.id?.in?.includes(PROJECT_A))) return null;
        return { id: PROJECT_A, project_manager_id: originalPmId, created_by_id: originalPmId };
      },
    },
    project_task_assignment: { findMany: async () => [] },
    project_main_task: { findMany: async () => [] },
    project_weekly_task: { findMany: async () => [] },
  } as any;
}

async function main() {
  const staff = user(STAFF_ID, RoleCode.STAFF);
  const supervisor = user(STAFF_ID, RoleCode.SUPERVISOR);
  const db = fakeDb();

  assert.deepEqual(await ProjectsService.managedProjectIds(staff, COMPANY_A, db), [PROJECT_A]);
  await ProjectsService.assertCanManageProject(staff, PROJECT_A, COMPANY_A, db);
  await assert.rejects(() => ProjectsService.assertCanManageProject(staff, PROJECT_B, COMPANY_A, db));
  await assert.rejects(() => ProjectsService.assertCanManageProject(staff, PROJECT_A, COMPANY_B, db));

  const inactiveDb = fakeDb({ actingActive: false });
  assert.deepEqual(await ProjectsService.managedProjectIds(staff, COMPANY_A, inactiveDb), []);
  await assert.rejects(() => ProjectsService.assertCanManageProject(staff, PROJECT_A, COMPANY_A, inactiveDb));

  const authority = await ProjectsService.getProjectAuthority(staff, PROJECT_A, COMPANY_A, db);
  assert.equal(authority.effective_role, 'ACTING_PROJECT_MANAGER');
  assert.equal(authority.is_acting_project_manager, true);
  assert.equal(authority.can_manage_project, true);
  assert.equal(authority.can_view_financials, true);
  assert.equal(authority.can_delegate_supervisor, false);
  assert.equal(authority.can_create_project, false);
  assert.equal(authority.can_delete_project, false);

  const ordinaryMemberDb = {
    project_member: {
      findMany: async ({ where }: any) => where.project_role ? [] : [{ project_id: PROJECT_A }],
      findFirst: async () => null,
    },
    project_project: {
      findMany: async () => [],
      findFirst: async ({ where }: any) => {
        const id = where.id ?? where.AND?.[0]?.id;
        return where.company_id === COMPANY_A && id === PROJECT_A
          ? { id: PROJECT_A, project_manager_id: 'pm-a' }
          : null;
      },
    },
    project_task_assignment: { findMany: async () => [] },
    project_main_task: { findMany: async () => [] },
    project_weekly_task: { findMany: async () => [] },
  } as any;
  const ordinaryAuthority = await ProjectsService.getProjectAuthority(staff, PROJECT_A, COMPANY_A, ordinaryMemberDb);
  assert.equal(ordinaryAuthority.can_manage_project, false);
  assert.equal(ordinaryAuthority.can_view_financials, false);
  assert.equal(ordinaryAuthority.can_manage_wbs, false);
  assert.equal(ordinaryAuthority.can_create_project, false);

  await assert.rejects(() => ProjectsService.assertCanDelegateProjectAuthority(staff, PROJECT_A, COMPANY_A, db));
  await assert.rejects(() => ProjectsService.assertCanDelegateProjectAuthority(supervisor, PROJECT_A, COMPANY_A, db));
  await assert.rejects(() => ProjectsService.assertCanDelegateProjectAuthority(
    user('root', RoleCode.SUPER_ADMIN), PROJECT_A, COMPANY_A, db,
  ));

  await ProjectsService.assertCanDelegateProjectAuthority(user('pm-a', RoleCode.PROJECT_MANAGER), PROJECT_A, COMPANY_A, db);
  await ProjectsService.assertCanDelegateProjectAuthority(user('om-a', RoleCode.OPERATIONAL_MANAGER), PROJECT_A, COMPANY_A, db);
  await ProjectsService.assertCanDelegateProjectAuthority(user('admin-a', RoleCode.COMPANY_ADMIN), PROJECT_A, COMPANY_A, db);
  // A PM cannot inherit another creator's authority, even in the same company.
  const otherCompanyPm = user('pm-other', RoleCode.PROJECT_MANAGER);
  await assert.rejects(() => ProjectsService.assertCanDelegateProjectAuthority(otherCompanyPm, PROJECT_A, COMPANY_A, db));
  await assert.rejects(() => ProjectsService.assertCanDelegateProjectAuthority(
    otherCompanyPm, PROJECT_A, COMPANY_B, db,
  ));

  assert.deepEqual(await ProjectsService.managedProjectIds(otherCompanyPm, COMPANY_A, db), []);
  assert.deepEqual(await ProjectsService.projectAccessWhere(otherCompanyPm, COMPANY_A, db), {
    OR: [
      { project_manager_id: 'pm-other' },
      { created_by_id: 'pm-other' },
      { AND: [{ source_type: 'CRM' }, { project_manager_id: null }, { status: 'PENDING_PM_APPROVAL' }] },
      { id: { in: [] } },
    ],
    tenant_id: 'tenant-a',
  });
  await assert.rejects(() => ProjectsService.assertCanViewProject(otherCompanyPm, PROJECT_A, COMPANY_A, db));
  await assert.rejects(() => ProjectsService.assertCanManageProject(otherCompanyPm, PROJECT_A, COMPANY_A, db));

  await ProjectsService.assertCanViewProject(user('pm-a', RoleCode.PROJECT_MANAGER), PROJECT_A, COMPANY_A, db);
  const pmAuthority = await ProjectsService.getProjectAuthority(user('pm-a', RoleCode.PROJECT_MANAGER), PROJECT_A, COMPANY_A, db);
  assert.equal(pmAuthority.effective_role, 'PROJECT_MANAGER');
  assert.equal(pmAuthority.is_project_manager, true);
  assert.equal(pmAuthority.is_acting_project_manager, false);
  assert.equal(pmAuthority.can_manage_project, true);
  assert.equal(pmAuthority.can_view_financials, true);
  assert.equal(pmAuthority.can_delegate_supervisor, true);
  assert.equal(pmAuthority.can_create_project, true);
  assert.equal(pmAuthority.can_delete_project, true);

  assert.equal(staff.active_role_code, RoleCode.STAFF, 'Project authority must not mutate the global IAM role');

  // Supervisor eligibility is based on the user's company-scoped role
  // assignment, not on whichever role happens to be active in their session.
  const operationalCandidateDb = {
    iam_user_company_membership: {
      findFirst: async ({ where }: any) => where.company_id === COMPANY_A && where.user_id === STAFF_ID
        ? { id: 'membership-a', tenant_id: 'tenant-a' }
        : null,
    },
    iam_user: {
      findFirst: async ({ where }: any) => where.id === STAFF_ID && where.is_active
        ? { id: STAFF_ID, role_level: 'STAFF' }
        : null,
    },
    iam_user_role: {
      findMany: async ({ where }: any) => where.company_id === COMPANY_A && where.user_id === STAFF_ID
        ? [{ role_id: 'staff-role-a' }]
        : [],
    },
    iam_role: {
      findFirst: async ({ where }: any) => where.tenant_id === 'tenant-a'
        && where.OR.some((scope: any) => scope.company_id === null)
        && where.OR.some((scope: any) => scope.company_id === COMPANY_A)
        && where.id.in.includes('staff-role-a')
        && where.role_code.in.includes(RoleCode.STAFF)
        ? { id: 'staff-role-a', company_id: null }
        : null,
    },
  } as any;
  await ProjectsService.assertOperationalCompanyMember(STAFF_ID, COMPANY_A, operationalCandidateDb);
  await assert.rejects(() => ProjectsService.assertOperationalCompanyMember(STAFF_ID, COMPANY_B, operationalCandidateDb));

  // A caller-owned transaction must be reused by the progress rollup. This
  // regression test prevents nested interactive transactions from returning.
  let projectProgressUpdate: any = null;
  const rollupTransaction = {
    project_main_task: {
      findMany: async () => [
        { weight: 1, progress: 25 },
        { weight: 3, progress: 75 },
      ],
    },
    project_project: {
      update: async ({ data }: any) => {
        projectProgressUpdate = data;
        return data;
      },
    },
  } as any;
  const rolledUpProgress = await ProjectsService.recalculateTaskTree(
    { projectId: PROJECT_A, companyId: COMPANY_A },
    rollupTransaction,
  );
  assert.equal(rolledUpProgress, 62.5);
  assert.deepEqual(projectProgressUpdate, { progress_percent: 62.5 });

  const accessRows = {
    assignments: [{ id: 'assignment-a', role_id: 'staff-role-a', company_id: COMPANY_A }],
    membership: { id: 'membership-a', tenant_id: 'tenant-a', company_id: COMPANY_A, user_id: STAFF_ID, status: 'ACTIVE' },
    roleRecords: [{ id: 'staff-role-a', tenant_id: 'tenant-a', company_id: null, role_code: RoleCode.STAFF, role_name: 'Staff' }],
    moduleAccess: [{ module_code: 'PROJECTS' }],
    userModuleAccess: [],
  } as any;
  const delegatedAccess = await loadUserAccessContext(
    STAFF_ID,
    { tenant_id: 'tenant-a', active_role_id: 'staff-role-a' },
    { ...accessRows, projectDelegated: true },
  );
  const ordinaryAccess = await loadUserAccessContext(
    STAFF_ID,
    { tenant_id: 'tenant-a', active_role_id: 'staff-role-a' },
    { ...accessRows, projectDelegated: false },
  );
  assert.equal(delegatedAccess.delegatedModules.includes('PROJECTS'), true);
  assert.equal(ordinaryAccess.delegatedModules.includes('PROJECTS'), false);
  const ordinaryStaffFrontendAccess = {
    enabledModules: ['PROJECTS'],
    delegatedModules: [],
    activeRoleCode: 'ROLE-STAFF',
  };
  const supervisorFrontendAccess = {
    ...ordinaryStaffFrontendAccess,
    delegatedModules: ['PROJECTS'],
  };
  assert.equal(canAccessRoute({ pathname: '/projects', ...ordinaryStaffFrontendAccess }), true);
  assert.equal(canAccessRoute({ pathname: '/tasks', ...ordinaryStaffFrontendAccess }), true);
  assert.equal(canAccessRoute({ pathname: '/projects', ...supervisorFrontendAccess }), true);
  assert.equal(getNavigationEntries(ordinaryStaffFrontendAccess).some((entry) => entry.href === '/projects'), true);
  assert.equal(canAccessRoute({ pathname: '/projects', ...ordinaryStaffFrontendAccess, enabledModules: [] }), false);
  assert.equal(getNavigationEntries(supervisorFrontendAccess).some((entry) => entry.href === '/projects'), true);

  console.log(JSON.stringify({
    status: 'PASS',
    acting_project_scope: PROJECT_A,
    cross_project_denied: true,
    cross_company_denied: true,
    delegation_by_acting_denied: true,
    global_role_unchanged: true,
    company_role_supervisor_eligibility: true,
    progress_rollup_reuses_transaction: true,
    supervisor_auto_project_delegation: true,
    supervisor_project_navigation_only: true,
    staff_self_submission_navigation: true,
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
