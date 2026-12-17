import { Transform } from 'class-transformer';

/** Not validator's `normalizeEmail`: it strips `+tag`, but `user+tag@x.com` is a separate address. */
export const NormalizeEmail = (): PropertyDecorator =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  );
