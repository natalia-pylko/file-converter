import { startInMemoryTracing } from '../../../test/support/in-memory-tracing';
import { AppLogger } from './app-logger';
import { requestContext } from './request-context';

/** Runs `fn` and returns everything the logger wrote to stdout. */
function captureStdout(fn: () => void): string {
  const chunks: string[] = [];
  const write = jest
    .spyOn(process.stdout, 'write')
    .mockImplementation((chunk: string | Uint8Array) => {
      chunks.push(String(chunk));
      return true;
    });
  try {
    fn();
  } finally {
    write.mockRestore();
  }
  return chunks.join('');
}

describe('AppLogger', () => {
  const event = { message: 'Registration succeeded', userId: 'uuid-1' };

  describe('production', () => {
    const logger = AppLogger.create('production');

    it('writes one JSON object per line with event fields at the top level', () => {
      const output = captureStdout(() => logger.log(event, 'Auth'));

      expect(JSON.parse(output.trim())).toMatchObject({
        level: 'log',
        context: 'Auth',
        message: 'Registration succeeded',
        userId: 'uuid-1',
      });
    });

    it('adds the request id inside a request, also to plain string messages', () => {
      const output = captureStdout(() =>
        requestContext.run({ requestId: 'req-7' }, () => {
          logger.log(event, 'Auth');
          logger.log('Started', 'App');
        }),
      );

      const [first, second] = output
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as object);
      expect(first).toMatchObject({ message: 'Registration succeeded', requestId: 'req-7' });
      expect(second).toMatchObject({ message: 'Started', requestId: 'req-7' });
    });

    it('has no request id outside a request', () => {
      const output = captureStdout(() => logger.log(event, 'Auth'));

      expect(JSON.parse(output.trim())).not.toHaveProperty('requestId');
    });

    it('still accepts a plain string message', () => {
      const output = captureStdout(() => logger.log('Started', 'App'));

      expect(JSON.parse(output.trim())).toMatchObject({ message: 'Started', context: 'App' });
    });

    it('drops debug and verbose levels', () => {
      const output = captureStdout(() => {
        logger.debug('debug line');
        logger.verbose('verbose line');
      });

      expect(output).toBe('');
    });
  });

  describe('production with tracing', () => {
    const logger = AppLogger.create('production');
    const tracing = startInMemoryTracing();
    afterAll(() => tracing.stop());

    it('adds the trace and span id of the current span', () => {
      tracing.tracer.startActiveSpan('work', (span) => {
        const { traceId, spanId } = span.spanContext();
        const output = captureStdout(() => logger.log(event, 'Auth'));
        span.end();

        expect(JSON.parse(output.trim())).toMatchObject({ traceId, spanId, userId: 'uuid-1' });
      });
    });

    it('has no trace fields outside a span', () => {
      const output = captureStdout(() => logger.log(event, 'Auth'));

      expect(JSON.parse(output.trim())).not.toHaveProperty('traceId');
    });
  });

  describe('development', () => {
    const logger = AppLogger.create('development');

    it('prints only the event message as plain text', () => {
      const output = captureStdout(() => logger.log(event, 'Auth'));

      expect(output).toContain('Registration succeeded');
      expect(output).not.toContain('userId');
      expect(() => JSON.parse(output.trim()) as unknown).toThrow();
    });
  });
});
