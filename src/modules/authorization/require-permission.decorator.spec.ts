import { Reflector } from '@nestjs/core';

import { ROUTE_PERMISSION, ROUTE_RECEIPT } from '@/core/access/route-access.constants';

import { ReceiptAccess, RequirePermission } from './require-permission.decorator';

class Decorated {
  @ReceiptAccess('Deletion-Receipt', 'users', 'delete')
  remove(): void {}

  @ReceiptAccess('X-Receipt')
  receiptOnly(): void {}

  @RequirePermission('test', 'read', { critical: true })
  read(): void {}

  @RequirePermission('test', 'write', { replayHeader: 'Idempotency-Key' })
  write(): void {}
}

describe('access decorators', () => {
  const reflector = new Reflector();
  const meta = (key: string, method: keyof Decorated): unknown =>
    reflector.get(key, Decorated.prototype[method]);

  it('ReceiptAccess stores the header in lowercase, as Node keys request headers', () => {
    expect(meta(ROUTE_RECEIPT, 'remove')).toEqual({ header: 'deletion-receipt' });
    expect(meta(ROUTE_PERMISSION, 'remove')).toEqual({ permission: 'users', action: 'delete' });
  });

  it('ReceiptAccess without a permission sets no requirement', () => {
    expect(meta(ROUTE_RECEIPT, 'receiptOnly')).toEqual({ header: 'x-receipt' });
    expect(meta(ROUTE_PERMISSION, 'receiptOnly')).toBeUndefined();
  });

  it('RequirePermission stores the requirement with its options', () => {
    expect(meta(ROUTE_PERMISSION, 'read')).toEqual({
      permission: 'test',
      action: 'read',
      critical: true,
    });
  });

  it('RequirePermission stores the replay header in lowercase', () => {
    expect(meta(ROUTE_PERMISSION, 'write')).toEqual({
      permission: 'test',
      action: 'write',
      replayHeader: 'idempotency-key',
    });
  });
});
