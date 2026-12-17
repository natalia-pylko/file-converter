import { applyDecorators } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';

import { PermissionDto } from './dto/permission.dto';
import { ApiRbacBadRequest, ApiRbacConflict, ApiRbacNotFound } from '../common/rbac-admin.docs';
import {
  LastRbacManagerException,
  RbacActionInUseException,
  RbacInUseException,
  RbacNameTakenException,
  RbacPermissionNotFoundException,
  RbacReservedNameException,
} from '../common/rbac-admin.exceptions';

const NOT_FOUND = { permissionNotFound: new RbacPermissionNotFoundException() };

export const ApiListPermissionsDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({ summary: 'List permissions with their actions (rbac@manage)' }),
    ApiOkResponse({ type: PermissionDto, isArray: true }),
  );

export const ApiCreatePermissionDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({ summary: 'Create a permission with its actions (rbac@manage)' }),
    ApiCreatedResponse({ type: PermissionDto }),
    ApiRbacBadRequest(),
    ApiRbacConflict({ nameTaken: new RbacNameTakenException() }),
  );

export const ApiReplacePermissionDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Replace a permission and its action set (rbac@manage)',
      description:
        'A new action joins grants with all actions, not grants with an explicit list. ' +
        'Removing an action listed in a grant is 409.',
    }),
    ApiOkResponse({ type: PermissionDto }),
    ApiRbacBadRequest(),
    ApiRbacNotFound(NOT_FOUND),
    ApiRbacConflict({
      nameTaken: new RbacNameTakenException(),
      actionInUse: new RbacActionInUseException(),
      reservedName: new RbacReservedNameException(),
      lastManager: new LastRbacManagerException(),
    }),
  );

export const ApiDeletePermissionDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Delete a permission (rbac@manage)',
      description: 'Only a permission without grants.',
    }),
    ApiNoContentResponse({ description: 'Deleted' }),
    ApiRbacBadRequest({}, null),
    ApiRbacNotFound(NOT_FOUND),
    ApiRbacConflict({
      inUse: new RbacInUseException(),
      reservedName: new RbacReservedNameException(),
    }),
  );
