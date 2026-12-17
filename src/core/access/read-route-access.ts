import type { Reflector } from '@nestjs/core';

import { resolveRouteAccess } from './resolve-route-access';
import { ROUTE_PERMISSION, ROUTE_PUBLIC, ROUTE_RECEIPT } from './route-access.constants';
import type {
  PermissionRequirement,
  ReceiptDeclaration,
  RouteAccess,
  RouteHandler,
} from './route-access.types';

/** Method-level only (like @UseThrottler): a class-level mark would hide a route that forgot its own. */
export function readRouteAccess(reflector: Reflector, handler: RouteHandler): RouteAccess {
  return resolveRouteAccess({
    isPublic: reflector.get<boolean | undefined>(ROUTE_PUBLIC, handler),
    requirement: reflector.get<PermissionRequirement | undefined>(ROUTE_PERMISSION, handler),
    receipt: reflector.get<ReceiptDeclaration | undefined>(ROUTE_RECEIPT, handler),
  });
}
