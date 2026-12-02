import { ConflictException } from '@nestjs/common';

/**
 * 409: the email is already in `users` (pending accounts included). Thrown by UsersService
 * on the unique violation; also documents the OpenAPI example (errorExample).
 * Reused later by email change (course 3.1.5).
 */
export class EmailTakenException extends ConflictException {
  constructor() {
    super('Email is already registered');
  }
}
