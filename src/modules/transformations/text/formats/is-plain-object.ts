/** The parsers produce only plain objects, arrays and scalars: "not an array" is enough. */
export const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
