/** Where it failed, without the message lines. The class name first: Nest needs it to see a stack. */
export function stackFramesOf(error: unknown): string | undefined {
  if (!(error instanceof Error) || !error.stack) {
    return undefined;
  }
  const frames = error.stack
    .replace(error.message, '')
    .split('\n')
    .filter((line) => /^\s+at /.test(line));
  return [error.constructor.name, ...frames].join('\n');
}
