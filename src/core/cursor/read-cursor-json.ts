/** Strict base64url → JSON object; null for anything else. Nothing in it is trusted yet. */
export function readCursorJson(encoded: string): Record<string, unknown> | null {
  const bytes = Buffer.from(encoded, 'base64url');
  // Buffer skips characters it does not know: only an exact round trip is really base64url.
  if (encoded === '' || bytes.toString('base64url') !== encoded) return null;
  try {
    const value: unknown = JSON.parse(bytes.toString('utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
