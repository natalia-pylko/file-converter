import { ArgumentsHost, Logger } from '@nestjs/common';
import { QueryFailedError } from 'typeorm';

import { ConfigService } from '@/core/config/config.service';
import { DatabaseOutageCheck } from '@/core/database/database-outage.check';
import { AppLogger } from '@/core/logging/app-logger';

import { HttpExceptionFilter } from './http-exception.filter';

const EMAIL = 'leak@example.com';
const HASH = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA';

function queryError(): QueryFailedError {
  const driverError = Object.assign(new Error(`duplicate key for ${EMAIL}`), {
    code: '23505',
    detail: `Key (email)=(${EMAIL}) already exists.`,
  });
  return new QueryFailedError('INSERT INTO users VALUES ($1, $2)', [EMAIL, HASH], driverError);
}

function brokenCode(): unknown {
  try {
    return (undefined as unknown as { email: string }).email;
  } catch (error) {
    return error;
  }
}

/** The real logger and Nest's real base filter: whoever prints the error is caught. */
describe.each(['production', 'development'])('HttpExceptionFilter output (%s)', (nodeEnv) => {
  const reply = jest.fn();
  const filter = Object.assign(
    new HttpExceptionFilter(
      new DatabaseOutageCheck({ get: () => undefined } as unknown as ConfigService),
    ),
    { httpAdapterHost: { httpAdapter: { isHeadersSent: () => false, reply } } },
  );
  const host = {
    getType: () => 'http',
    getArgByIndex: () => ({}),
    switchToHttp: () => ({
      getRequest: () => ({ method: 'POST', url: '/users', id: 'req-1' }),
      getResponse: () => ({}),
    }),
  } as unknown as ArgumentsHost;

  beforeEach(() => {
    reply.mockClear();
    Logger.overrideLogger(AppLogger.create(nodeEnv));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    Logger.overrideLogger(['log', 'warn', 'error', 'debug', 'verbose', 'fatal']);
  });

  /** Everything written to the process streams while the filter handles the error. */
  function outputOf(error: unknown): string {
    const written: string[] = [];
    for (const stream of [process.stdout, process.stderr]) {
      jest.spyOn(stream, 'write').mockImplementation((chunk) => {
        written.push(String(chunk));
        return true;
      });
    }
    try {
      filter.catch(error, host);
    } finally {
      jest.restoreAllMocks();
    }
    return written.join('');
  }

  it('a failed query: class, code and frames, but no message, SQL or parameters', () => {
    const output = outputOf(queryError());

    for (const secret of [EMAIL, HASH, 'argon2', 'INSERT', 'duplicate key', 'parameters']) {
      expect(output).not.toContain(secret);
    }
    expect(output).toContain('QueryFailedError');
    expect(output).toContain('23505');
    expect(output).toMatch(/at queryError .*http-exception\.filter\.output\.spec\.ts:\d+:\d+/);
  });

  it('a bug in the code: class and place, but no message', () => {
    const output = outputOf(brokenCode());

    expect(output).toContain('TypeError');
    expect(output).toMatch(/at brokenCode .*http-exception\.filter\.output\.spec\.ts:\d+:\d+/);
    expect(output).not.toContain('Cannot read properties');
  });

  it('a thrown non-error: its type only', () => {
    const output = outputOf(EMAIL);

    expect(output).toContain('(string)');
    expect(output).not.toContain(EMAIL);
  });

  it('the client gets the same 500 body', () => {
    outputOf(queryError());

    expect(reply).toHaveBeenCalledWith(
      {},
      { statusCode: 500, message: 'Internal server error' },
      500,
    );
  });

  it('a library error with its own status keeps the status and message for the client', () => {
    const output = outputOf(Object.assign(new Error('Body is too large'), { statusCode: 413 }));

    expect(reply).toHaveBeenCalledWith({}, { statusCode: 413, message: 'Body is too large' }, 413);
    expect(output).not.toContain('Body is too large');
  });
});
