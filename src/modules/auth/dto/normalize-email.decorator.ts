import { Transform } from 'class-transformer';

/**
 * Trims and lower-cases an email before validation.
 * Deliberately NOT validator's `normalizeEmail`: it strips `+tag`, but `user+tag@x.com` is a separate address.
 * Requires `ValidationPipe({ transform: true })`.
 */
export const NormalizeEmail = (): PropertyDecorator =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  );
