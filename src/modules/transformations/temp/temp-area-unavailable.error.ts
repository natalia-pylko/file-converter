/** The disk refused; only the system code is kept, a message would carry the path. */
export class TempAreaUnavailableError extends Error {
  constructor(readonly errorCode: string) {
    super('The temporary area is unavailable');
    this.name = 'TempAreaUnavailableError';
  }
}
