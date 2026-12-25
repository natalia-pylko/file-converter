import { ValidateIf } from 'class-validator';

/** Present means checked: `null` or `''` is a 400, only a missing key skips. */
export const IfPresent = (): PropertyDecorator =>
  ValidateIf((_object, value) => value !== undefined);
