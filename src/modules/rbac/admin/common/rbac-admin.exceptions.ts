import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';

import { codedErrorBody } from '@/core/http/errors/error-response.dto';

// No entity names or ids in the body: the client learns only the code.

export class RbacRoleNotFoundException extends NotFoundException {
  constructor() {
    super(codedErrorBody(404, 'Not Found', 'Role not found', 'rbac_role_not_found'));
  }
}

export class RbacPermissionNotFoundException extends NotFoundException {
  constructor() {
    super(codedErrorBody(404, 'Not Found', 'Permission not found', 'rbac_permission_not_found'));
  }
}

export class RbacGrantNotFoundException extends NotFoundException {
  constructor() {
    super(codedErrorBody(404, 'Not Found', 'Grant not found', 'rbac_grant_not_found'));
  }
}

export class RbacUserNotFoundException extends NotFoundException {
  constructor() {
    super(codedErrorBody(404, 'Not Found', 'User not found', 'user_not_found'));
  }
}

export class RbacUserBeingDeletedException extends ConflictException {
  constructor() {
    super(
      codedErrorBody(
        409,
        'Conflict',
        'The user is being deleted or is already deleted',
        'rbac_user_deleted',
      ),
    );
  }
}

export class RbacNameTakenException extends ConflictException {
  constructor() {
    super(codedErrorBody(409, 'Conflict', 'The name is already taken', 'rbac_name_taken'));
  }
}

export class RbacGrantExistsException extends ConflictException {
  constructor() {
    super(
      codedErrorBody(409, 'Conflict', 'The role already has this permission', 'rbac_grant_exists'),
    );
  }
}

/** A role or permission still referenced by grants or users (ON DELETE RESTRICT). */
export class RbacInUseException extends ConflictException {
  constructor() {
    super(codedErrorBody(409, 'Conflict', 'The entity is in use', 'rbac_in_use'));
  }
}

export class RbacActionInUseException extends ConflictException {
  constructor() {
    super(codedErrorBody(409, 'Conflict', 'The action is listed in a grant', 'rbac_action_in_use'));
  }
}

/** A role or permission name the code depends on cannot be renamed or deleted. */
export class RbacReservedNameException extends ConflictException {
  constructor() {
    super(
      codedErrorBody(
        409,
        'Conflict',
        'A system role or permission cannot be renamed or deleted',
        'rbac_reserved_name',
      ),
    );
  }
}

/** The change would leave no active user with rbac@manage. */
export class LastRbacManagerException extends ConflictException {
  constructor() {
    super(
      codedErrorBody(
        409,
        'Conflict',
        'The change would leave no active RBAC administrator',
        'rbac_last_manager',
      ),
    );
  }
}

export class RbacActionNotInPermissionException extends BadRequestException {
  constructor() {
    super(
      codedErrorBody(
        400,
        'Bad Request',
        'An action does not belong to the permission',
        'rbac_action_not_in_permission',
      ),
    );
  }
}
