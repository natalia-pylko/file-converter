import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { MailService } from '@/core/mail/mail.service';
import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
import { RegistrationSettings } from '@/modules/auth/registration/registration-settings';

import { createTestApp } from '../../../support/create-test-app';
import { truncateTables } from '../../../support/db-utils';
import { FakeMailService } from '../../../support/fake-mail.service';

/** Shared by the registration-with-confirmation e2e files (register, confirm, resend). */

export const CONFIRM_URL = 'http://localhost:5174/confirm-email';
export const valid = { email: 'user@example.com', password: 'Secret123' };

export interface ConfirmationRequired {
  confirmationRequired: true;
  method: string;
  attemptId: string;
  expiresInSeconds: number;
  resendAfterSeconds: number;
}

export interface ConfirmationRow {
  id: string;
  method: string;
  secret_hash: string;
  attempts: number;
  expires_at: Date;
  last_sent_at: Date | null;
  used_at: Date | null;
}

/** RegistrationSettings without `readonly`: only tests change settings at runtime. */
export type MutableRegistrationSettings = {
  -readonly [K in keyof RegistrationSettings]: RegistrationSettings[K];
};

/** Confirmation on, fake mailbox, empty tables. `settings` is live: a test may change it. */
export async function startApp(method: ConfirmationMethod) {
  const mail = new FakeMailService();
  const settings: MutableRegistrationSettings = {
    confirmationEnabled: true,
    method,
    confirmUrl: CONFIRM_URL,
  };
  const app = await createTestApp({
    overrides: [
      { provide: MailService, useValue: mail },
      { provide: RegistrationSettings, useValue: settings },
    ],
  });
  await truncateTables(app, 'email_confirmations', 'users');
  return { app, mail, settings };
}

export const register = (app: NestFastifyApplication, body: object = valid) =>
  app.inject({ method: 'POST', url: '/auth/register', payload: body });

export const confirm = (app: NestFastifyApplication, body: object) =>
  app.inject({ method: 'POST', url: '/auth/register/confirm', payload: body });

export const resend = (app: NestFastifyApplication, email: string = valid.email) =>
  app.inject({ method: 'POST', url: '/auth/register/resend', payload: { email } });

export const query = <T>(app: NestFastifyApplication, sql: string, params: unknown[] = []) =>
  app.get(DataSource).query<T[]>(sql, params);

export const userStatus = async (app: NestFastifyApplication): Promise<string | undefined> => {
  const [row] = await query<{ status: string }>(app, 'SELECT status FROM users WHERE email = $1', [
    valid.email,
  ]);
  return row?.status;
};

export const confirmationRows = (app: NestFastifyApplication) =>
  query<ConfirmationRow>(app, 'SELECT * FROM email_confirmations');
