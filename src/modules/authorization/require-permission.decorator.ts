import { applyDecorators, SetMetadata } from '@nestjs/common';

import { ROUTE_PERMISSION, ROUTE_RECEIPT } from '@/core/access/route-access.constants';
import type { PermissionRequirement, ReceiptDeclaration } from '@/core/access/route-access.types';

export const RequirePermission = (
  permission: string,
  action: string,
  options: { critical?: boolean } = {},
): MethodDecorator =>
  SetMetadata<string, PermissionRequirement>(ROUTE_PERMISSION, {
    permission,
    action,
    ...options,
  });

/** With the header the handler checks the receipt; without it the permission applies, if given. */
export const ReceiptAccess = (
  header: string,
  ...permission: [] | [permission: string, action: string]
): MethodDecorator => {
  // Node lowercases incoming header names, so 'Deletion-Receipt' must be stored as 'deletion-receipt'.
  const receipt = SetMetadata<string, ReceiptDeclaration>(ROUTE_RECEIPT, {
    header: header.toLowerCase(),
  });
  return permission.length ? applyDecorators(receipt, RequirePermission(...permission)) : receipt;
};
