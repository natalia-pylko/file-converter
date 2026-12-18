import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';

import { MailService } from '@/core/mail/mail.service';
import { EmailChangeSettings } from '@/modules/users/email-change/email-change-settings';
import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';

import { FakeMailService } from '../../../support/fake-mail.service';
import { grant } from '../../rbac/rbac-test-kit';
import { Actor, resetWorld, startViewApp, ViewApp } from '../users-kit';

/** `users@update` only: enough for the Self email change. */
export const EDITOR = 'scn-editor';
/** `users@read` only: no right to change anything. */
export const VIEWER = 'scn-viewer';
export const CONFIRM_URL = 'http://localhost:5174/confirm-email-change';

export interface EmailChangeWorld extends ViewApp {
  mail: FakeMailService;
}

export interface ChallengeRow {
  id: string;
  new_email: string;
  method: string;
  secret_hash: string;
  attempts: number;
  last_sent_at: Date;
  consumed_at: Date | null;
  consumed_reason: string | null;
}

/** Real app, real RBAC and transactions; only the mail and the method are replaced. */
export async function startEmailChangeApp(
  method: ConfirmationMethod = ConfirmationMethod.Otp,
): Promise<EmailChangeWorld> {
  const mail = new FakeMailService();
  const world = await startViewApp({
    overrides: [
      { provide: MailService, useValue: mail },
      { provide: EmailChangeSettings, useValue: { method, confirmUrl: CONFIRM_URL } },
    ],
  });
  await resetWorld(world.app);
  await grant(world.app, EDITOR, 'users', ['read', 'update']);
  await grant(world.app, VIEWER, 'users', ['read']);
  return { ...world, mail };
}

export const postAs = (app: NestFastifyApplication, url: string, payload: unknown, actor?: Actor) =>
  app.inject({
    method: 'POST',
    url,
    cookies: actor?.cookies,
    headers: { 'content-type': 'application/json' },
    payload: JSON.stringify(payload),
  });

export const challengesOf = (app: NestFastifyApplication, userId: string) =>
  app
    .get(DataSource)
    .query<
      ChallengeRow[]
    >('SELECT * FROM email_change_challenges WHERE user_id = $1 ORDER BY created_at', [userId]);

/** Moves the last letter back in time: the 60 s pause (or the 10 min lifetime) has passed. */
export const ageLetter = (app: NestFastifyApplication, challengeId: string, seconds: number) =>
  app.get(DataSource).query(
    `UPDATE email_change_challenges SET last_sent_at = last_sent_at - make_interval(secs => $2)
       WHERE id = $1`,
    [challengeId, seconds],
  );

export const emailOf = async (app: NestFastifyApplication, userId: string): Promise<string> => {
  const [row] = await app
    .get(DataSource)
    .query<{ email: string }[]>('SELECT email FROM users WHERE id = $1', [userId]);
  return row.email;
};
