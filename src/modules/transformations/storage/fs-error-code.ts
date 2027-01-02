// Not `errorCodeOf`: it needs `instanceof Error`, which fs errors fail under Jest.
export const fsCode = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
