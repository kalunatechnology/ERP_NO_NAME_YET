import assert from 'node:assert/strict';
import prisma from '../src/config/database';
import { upsertDdmrpBuffer } from '../src/modules/inventory/advanced/ddmrp.service';

async function main() {
  const db = prisma as any;
  const originalFindFirst = db.master_product.findFirst;
  const originalBufferFindFirst = db.inv_ddmrp_buffer.findFirst;
  const originalBufferCreate = db.inv_ddmrp_buffer.create;
  let productQuery: any;
  let bufferCreated = false;

  try {
    db.master_product.findFirst = async ({ where }: any) => {
      productQuery = where;
      return null;
    };
    db.inv_ddmrp_buffer.findFirst = async () => null;
    db.inv_ddmrp_buffer.create = async () => {
      bufferCreated = true;
      return {};
    };

    await assert.rejects(
      () => upsertDdmrpBuffer({
        companyId: 'company-a',
        tenantId: 'tenant-a',
        productId: 'product-from-company-b',
        adu: 1,
        dltDays: 1,
      }),
      /product tidak ditemukan/i,
    );
    assert.deepEqual(productQuery, {
      id: 'product-from-company-b',
      company_id: 'company-a',
      tenant_id: 'tenant-a',
    });
    assert.equal(bufferCreated, false, 'A foreign-company product must never create a local DDMRP buffer.');

    console.log('DDMRP company-scope checks passed');
  } finally {
    db.master_product.findFirst = originalFindFirst;
    db.inv_ddmrp_buffer.findFirst = originalBufferFindFirst;
    db.inv_ddmrp_buffer.create = originalBufferCreate;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
