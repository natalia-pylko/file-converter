import { applyDecorators } from '@nestjs/common';
import { ApiOkResponse, ApiOperation } from '@nestjs/swagger';

import { UserRolesDto } from './dto/user-roles.dto';
import { ApiRbacBadRequest, ApiRbacConflict, ApiRbacNotFound } from '../common/rbac-admin.docs';
import {
  LastRbacManagerException,
  RbacRoleNotFoundException,
  RbacUserBeingDeletedException,
  RbacUserNotFoundException,
} from '../common/rbac-admin.exceptions';

export const ApiGetUserRolesDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({ summary: 'Role ids of a user (rbac@manage)' }),
    ApiOkResponse({ type: UserRolesDto }),
    ApiRbacBadRequest({}, null),
    ApiRbacNotFound({ userNotFound: new RbacUserNotFoundException() }),
  );

export const ApiReplaceUserRolesDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Replace the roles of a user (rbac@manage)',
      description: 'Takes effect on the user’s next request, without a new token. [] removes all.',
    }),
    ApiOkResponse({ type: UserRolesDto }),
    ApiRbacBadRequest({}, 'each value in roleIds must be a UUID'),
    ApiRbacNotFound({
      userNotFound: new RbacUserNotFoundException(),
      roleNotFound: new RbacRoleNotFoundException(),
    }),
    ApiRbacConflict({
      lastManager: new LastRbacManagerException(),
      userBeingDeleted: new RbacUserBeingDeletedException(),
    }),
  );
