import { ConflictException } from '@nestjs/common';

/** 409: the email is already in `users`, pending accounts included. */
export class EmailTakenException extends ConflictException {
  constructor() {
    super('Email is already registered');
  }
}
