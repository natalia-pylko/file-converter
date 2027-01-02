import { applyDecorators, SetMetadata } from '@nestjs/common';

import { ROUTE_PERMISSION, ROUTE_RECEIPT } from '@/core/access/route-access.constants';
import type { PermissionRequirement, ReceiptDeclaration } from '@/core/access/route-access.types';

import { ApiProtectedRouteDocs, ApiReceiptHeader } from './require-permission.docs';

export const RequirePermission = (
  permission: string,
  action: string,
  { replayHeader, ...options }: { critical?: boolean; replayHeader?: string } = {},
): MethodDecorator =>
  applyDecorators(
    SetMetadata<string, PermissionRequirement>(ROUTE_PERMISSION, {
      permission,
      action,
      ...options,
      ...(replayHeader !== undefined && { replayHeader: replayHeader.toLowerCase() }),
    }),
    ApiProtectedRouteDocs(),
  );

/** With the header the handler checks the receipt; without it the permission applies, if given. */
export const ReceiptAccess = (
  header: string,
  ...permission: [] | [permission: string, action: string]
): MethodDecorator => {
  // Node lowercases incoming header names, so 'Deletion-Receipt' must be stored as 'deletion-receipt'.
  const receipt = applyDecorators(
    SetMetadata<string, ReceiptDeclaration>(ROUTE_RECEIPT, { header: header.toLowerCase() }),
    ApiReceiptHeader(header, { withPermission: permission.length > 0 }),
  );
  return permission.length ? applyDecorators(receipt, RequirePermission(...permission)) : receipt;
};
