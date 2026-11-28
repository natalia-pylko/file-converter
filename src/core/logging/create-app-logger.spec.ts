import { createAppLogger } from './create-app-logger';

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

describe('createAppLogger', () => {
  it('writes one JSON object per line in production', () => {
    const output = captureStdout(() =>
      createAppLogger('production').log('User registered', 'Auth'),
    );

    const entry = JSON.parse(output.trim()) as Record<string, unknown>;
    expect(entry).toMatchObject({ level: 'log', context: 'Auth', message: 'User registered' });
  });

  it('writes plain text outside production', () => {
    const output = captureStdout(() =>
      createAppLogger('development').log('User registered', 'Auth'),
    );

    expect(() => JSON.parse(output.trim()) as unknown).toThrow();
    expect(output).toContain('User registered');
  });
});
