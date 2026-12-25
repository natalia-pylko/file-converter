/** Postgres timestamptz as JSON: microseconds and Z. */
const DB_TIME = /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export const isIsoTime = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  const time = new Date(value);
  // The round trip rejects 30 February, which Date would quietly move to March.
  return !Number.isNaN(time.getTime()) && time.toISOString() === value;
};

export const isDbTime = (value: unknown): value is string =>
  typeof value === 'string' && DB_TIME.test(value) && isIsoTime(value.replace(/\d{3}Z$/, 'Z'));
