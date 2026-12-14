import { applyDecorators } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';

import { GrantDto } from './dto/grant.dto';
import {
  ApiRbacBadRequest,
  ApiRbacConflict,
  ApiRbacNotFound,
  rbacErrorExample,
} from './rbac-admin.docs';
import {
  LastRbacManagerException,
  RbacActionNotInPermissionException,
  RbacGrantExistsException,
  RbacGrantNotFoundException,
  RbacPermissionNotFoundException,
  RbacRoleNotFoundException,
} from './rbac-admin.exceptions';

const FOREIGN_ACTION = {
  actionNotInPermission: rbacErrorExample(
    'Action of another permission',
    new RbacActionNotInPermissionException(),
  ),
};
const GRANT_VALIDATION = 'roleId must be a UUID';
const REFERENCES_NOT_FOUND = {
  roleNotFound: new RbacRoleNotFoundException(),
  permissionNotFound: new RbacPermissionNotFoundException(),
};

export const ApiListGrantsDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({ summary: 'List grants of roles (rbac@manage)' }),
    ApiOkResponse({ type: GrantDto, isArray: true }),
  );

export const ApiCreateGrantDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({
      summary: 'Grant a permission to a role (rbac@manage)',
      description: 'Missing or empty `actions`: every current and future action.',
    }),
    ApiCreatedResponse({ type: GrantDto }),
    ApiRbacBadRequest(FOREIGN_ACTION, GRANT_VALIDATION),
    ApiRbacNotFound(REFERENCES_NOT_FOUND),
    ApiRbacConflict({ grantExists: new RbacGrantExistsException() }),
  );

export const ApiReplaceGrantDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({ summary: 'Replace a grant: pair and actions (rbac@manage)' }),
    ApiOkResponse({ type: GrantDto }),
    ApiRbacBadRequest(FOREIGN_ACTION, GRANT_VALIDATION),
    ApiRbacNotFound({ grantNotFound: new RbacGrantNotFoundException(), ...REFERENCES_NOT_FOUND }),
    ApiRbacConflict({
      grantExists: new RbacGrantExistsException(),
      lastManager: new LastRbacManagerException(),
    }),
  );

export const ApiDeleteGrantDocs = (): MethodDecorator =>
  applyDecorators(
    ApiOperation({ summary: 'Delete a grant (rbac@manage)' }),
    ApiNoContentResponse({ description: 'Deleted' }),
    ApiRbacBadRequest({}, 'grantId must be a UUID'),
    ApiRbacNotFound({ grantNotFound: new RbacGrantNotFoundException() }),
    ApiRbacConflict({ lastManager: new LastRbacManagerException() }),
  );
