import { HttpException } from '@nestjs/common';

import {
  ConfirmationAttemptsExhaustedException,
  InvalidConfirmationException,
} from '@/core/email-challenge/email-challenge.exceptions';
import { InvalidSessionException } from '@/modules/auth/auth.exceptions';

import { DeletionAlreadyStartedException } from '../deletion.exceptions';
import type { SelfDeletionRefusal } from './self-deletion.types';

/** 400, 429, 409, or 401 for a user who is no longer active. */
export function toRefusalException(kind: SelfDeletionRefusal['kind']): HttpException {
  switch (kind) {
    case 'invalid':
      return new InvalidConfirmationException();
    case 'exhausted':
      return new ConfirmationAttemptsExhaustedException();
    case 'job_exists':
      return new DeletionAlreadyStartedException();
    case 'inactive':
      return new InvalidSessionException();
  }
}
