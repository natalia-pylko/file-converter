import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { ConfirmationMethod } from '@/core/email-challenge/confirmation-method.enum';
import { MailService } from '@/core/mail/mail.service';
import { SelfDeletionSettings } from '@/modules/users/deletion/self/self-deletion-settings';

import { FakeMailService } from '../../../support/fake-mail.service';
import { query } from '../../auth/registration/registration-test-kit';
import { grant } from '../../rbac/rbac-test-kit';
import { Actor, resetWorld, startViewApp, ViewApp } from '../users-kit';

/** `users@delete` only: enough to delete yourself. */
export const DELETER = 'scn-deleter';
export const CONFIRM_URL = 'http://localhost:5174/confirm-deletion';

export interface SelfDeletionWorld extends ViewApp {
  mail: FakeMailService;
}

export interface DeletionChallengeRow {
  id: string;
  method: string;
  secret_hash: string;
  attempts: number;
  last_sent_at: Date;
  consumed_at: Date | null;
  consumed_reason: string | null;
}

/** Real app, real RBAC and transactions; only the mail and the method are replaced. */
export async function startSelfDeletionApp(
  method: ConfirmationMethod = ConfirmationMethod.Otp,
): Promise<SelfDeletionWorld> {
  const mail = new FakeMailService();
  const world = await startViewApp({
    overrides: [
      { provide: MailService, useValue: mail },
      { provide: SelfDeletionSettings, useValue: { method, confirmUrl: CONFIRM_URL } },
    ],
  });
  await resetWorld(world.app);
  await grant(world.app, DELETER, 'users', ['delete']);
  return { ...world, mail };
}

/** No payload → no body and no content type, like a bare fetch POST. */
export const postDeletion = (
  app: NestFastifyApplication,
  url: string,
  actor?: Actor,
  payload?: unknown,
  headers: Record<string, string> = {},
) =>
  app.inject({
    method: 'POST',
    url,
    cookies: actor?.cookies,
    headers: { ...(payload !== undefined && { 'content-type': 'application/json' }), ...headers },
    ...(payload !== undefined && { payload: JSON.stringify(payload) }),
  });

export const deletionChallengesOf = (app: NestFastifyApplication, userId: string) =>
  query<DeletionChallengeRow>(
    app,
    'SELECT * FROM deletion_challenges WHERE user_id = $1 ORDER BY created_at',
    [userId],
  );

/** Moves the last letter back in time: the 60 s pause (or the 10 min lifetime) has passed. */
export const ageDeletionLetter = (
  app: NestFastifyApplication,
  challengeId: string,
  seconds: number,
) =>
  query(
    app,
    `UPDATE deletion_challenges SET last_sent_at = last_sent_at - make_interval(secs => $2)
     WHERE id = $1`,
    [challengeId, seconds],
  );
