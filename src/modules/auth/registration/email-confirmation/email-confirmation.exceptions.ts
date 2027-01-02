import { BadRequestException } from '@nestjs/common';

// Shared confirmation errors live in src/core/email-challenge/email-challenge.exceptions.ts.

/** 400 on resend: unknown or already active email — one answer for both. */
export class NoPendingConfirmationException extends BadRequestException {
  constructor() {
    super('No pending confirmation for this email');
  }
}
