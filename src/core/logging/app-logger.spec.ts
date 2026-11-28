import { AppLogger } from './app-logger';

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
