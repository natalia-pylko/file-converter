import { applyDecorators } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';

import { RoleDto } from './dto/role.dto';
import { ApiRbacBadRequest, ApiRbacConflict, ApiRbacNotFound } from '../common/rbac-admin.docs';
import {
  RbacInUseException,
  RbacNameTakenException,
  RbacReservedNameException,
  RbacRoleNotFoundException,
} from '../common/rbac-admin.exceptions';

const NOT_FOUND = { roleNotFound: new RbacRoleNotFoundException() };

export const ApiListRolesDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({ summary: 'List roles (rbac@manage)' }),
    ApiOkResponse({ type: RoleDto, isArray: true }),
  );

export const ApiCreateRoleDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({ summary: 'Create a role (rbac@manage)' }),
    ApiCreatedResponse({ type: RoleDto }),
    ApiRbacBadRequest(),
    ApiRbacConflict({ nameTaken: new RbacNameTakenException() }),
  );

export const ApiReplaceRoleDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Replace a role (rbac@manage)',
      description: 'Replaces name and description; a missing description becomes null.',
    }),
    ApiOkResponse({ type: RoleDto }),
    ApiRbacBadRequest(),
    ApiRbacNotFound(NOT_FOUND),
    ApiRbacConflict({
      nameTaken: new RbacNameTakenException(),
      reservedName: new RbacReservedNameException(),
    }),
  );

export const ApiDeleteRoleDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Delete a role (rbac@manage)',
      description: 'Only a role without grants and without users.',
    }),
    ApiNoContentResponse({ description: 'Deleted' }),
    ApiRbacBadRequest({}, null),
    ApiRbacNotFound(NOT_FOUND),
    // No lastManager here: a role in use is stopped by RESTRICT first.
    ApiRbacConflict({
      inUse: new RbacInUseException(),
      reservedName: new RbacReservedNameException(),
    }),
  );
