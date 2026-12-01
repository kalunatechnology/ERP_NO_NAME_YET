import assert from 'node:assert/strict';
import prisma from '../src/config/database';
import { CoreService } from '../src/modules/core/core.service';

async function main() {
  const model = prisma.core_app_notification as any;
  const originals = new Map<string, unknown>();
  const calls: Array<{ method: string; args: any }> = [];
  let notificationUpdateCount = 1;

  const stub = (method: string, implementation: (args: any) => unknown) => {
    originals.set(method, model[method]);
    model[method] = implementation;
  };

  try {
    stub('updateMany', async (args) => {
      calls.push({ method: 'updateMany', args });
      return { count: notificationUpdateCount };
    });
    stub('findMany', async (args) => {
      calls.push({ method: 'findMany', args });
      return [];
    });
    stub('count', async (args) => {
      calls.push({ method: 'count', args });
      return 0;
    });

    await CoreService.markAsRead('notification-a', 'user-a', 'company-a');
    assert.deepEqual(calls.at(-1)?.args.where, {
      id: 'notification-a',
      recipient_id: 'user-a',
      company_id: 'company-a',
    });

    await CoreService.markAsRead('notification-b', 'user-a', null);
    assert.deepEqual(calls.at(-1)?.args.where, {
      id: 'notification-b',
      recipient_id: 'user-a',
      company_id: null,
    });

    notificationUpdateCount = 0;
    await assert.rejects(
      CoreService.markAsRead('foreign-notification', 'user-a', 'company-a'),
      /notification/i,
    );
    notificationUpdateCount = 1;

    await CoreService.markNotificationsRead('user-a', 'company-a');
    assert.deepEqual(calls.at(-1)?.args.where, {
      recipient_id: 'user-a',
      company_id: 'company-a',
      is_read: false,
    });

    await CoreService.getNotifications('user-a', 'company-a');
    const reads = calls.filter((call) => call.method === 'findMany' || call.method === 'count').slice(-2);
    assert.equal(reads.length, 2);
    for (const call of reads) assert.equal(call.args.where.company_id, 'company-a');

    await CoreService.getNotifications('user-a', null);
    const nullCompanyReads = calls.filter((call) => call.method === 'findMany' || call.method === 'count').slice(-2);
    assert.equal(nullCompanyReads.length, 2);
    for (const call of nullCompanyReads) assert.equal(call.args.where.company_id, null);

    await CoreService.markAllAsRead('user-a', null);
    assert.deepEqual(calls.at(-1)?.args.where, {
      recipient_id: 'user-a',
      company_id: null,
      is_read: false,
    });

    console.log('core notification company-scope checks passed');
  } finally {
    for (const [method, implementation] of originals) model[method] = implementation;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
