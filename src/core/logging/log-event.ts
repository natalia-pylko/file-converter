/**
 * A log entry with searchable fields: `logger.log({ message: 'Registration succeeded', userId })`.
 * Text output shows `message`; JSON output puts every field at the top level.
 */
export interface LogEvent {
  message: string;
  [field: string]: unknown;
}

export function isLogEvent(value: unknown): value is LogEvent {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as { message?: unknown }).message === 'string'
  );
}
