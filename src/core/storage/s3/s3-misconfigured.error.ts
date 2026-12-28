/** Only the code: the bucket, the endpoint and the credentials must not reach the crash output. */
export class S3MisconfiguredError extends Error {
  constructor(readonly errorCode: string) {
    super(`S3 bucket check failed: ${errorCode}`);
    this.name = 'S3MisconfiguredError';
  }
}
