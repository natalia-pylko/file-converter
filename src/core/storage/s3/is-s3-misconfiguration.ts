/** The server answered and refused: a retry cannot help, unlike 408, 429, 5xx or a network error. */
export function isS3Misconfiguration(error: unknown): boolean {
  const { $metadata } = (error ?? {}) as { $metadata?: { httpStatusCode?: number } };
  const status = $metadata?.httpStatusCode;

  return status !== undefined && status >= 300 && status < 500 && status !== 408 && status !== 429;
}
