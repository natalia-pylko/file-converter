import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { QueryFailedError } from 'typeorm';

import { AppLogger } from '@/core/logging/app-logger';
import { PasswordService } from '@/modules/auth/password/password.service';

import { createTestApp } from '../../support/create-test-app';
import { truncateTables } from '../../support/db-utils';

const EMAIL = 'leak@example.com';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA';

describe('Log of an unexpected error (e2e)', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createTestApp();
    app.useLogger(AppLogger.create('production'));
    await truncateTables(app, 'email_confirmations', 'users');
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await app?.close();
  });

  it('a failed query → 500, and its SQL and parameters are not printed', async () => {
    const error = new QueryFailedError(
      'INSERT INTO users VALUES ($1, $2)',
      [EMAIL, HASH],
      Object.assign(new Error(`value too long: ${EMAIL}`), { code: '22001' }),
    );
    jest.spyOn(app.get(PasswordService), 'hash').mockRejectedValue(error);
    // The process streams, not one logger: whoever prints the error is caught.
    const written: string[] = [];
    for (const stream of [process.stdout, process.stderr]) {
      jest.spyOn(stream, 'write').mockImplementation((chunk) => {
        written.push(String(chunk));
        return true;
      });
    }

    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: EMAIL, password: 'Secret123' },
    });
    const output = written.join('');
    jest.restoreAllMocks();

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ statusCode: 500, message: 'Internal server error' });
    for (const secret of [EMAIL, HASH, 'INSERT', 'value too long', 'parameters']) {
      expect(output).not.toContain(secret);
    }
    expect(output).toContain('"errorName":"QueryFailedError"');
    expect(output).toContain('"errorCode":"22001"');
    expect(output).toContain('error-log.e2e-spec.ts');
  });
});
