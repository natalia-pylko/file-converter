import { ConflictException, NotFoundException } from '@nestjs/common';

import { codedErrorBody } from '@/core/http/errors/error-response.dto';

/** 409: the email is already in `users`, pending accounts included. */
export class EmailTakenException extends ConflictException {
  constructor() {
    super('Email is already registered');
  }
}

/** 404: no such user, or a photo that must not be served; one body for every cause, so it leaks nothing. */
export class UserNotFoundException extends NotFoundException {
  constructor() {
    super(codedErrorBody(404, 'Not Found', 'User not found', 'user_not_found'));
  }
}

/** 409: the target is `pending`, `deleting` or `deleted`; editing never bypasses those flows. */
export class UserNotEditableException extends ConflictException {
  constructor() {
    super(
      codedErrorBody(
        409,
        'Conflict',
        'User cannot be edited in its current state',
        'user_not_editable',
      ),
    );
  }
}
