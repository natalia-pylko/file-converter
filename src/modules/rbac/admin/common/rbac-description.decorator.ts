import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';

import { RBAC_DESCRIPTION_MAX } from './rbac-admin.constants';

/** Trimmed; empty or missing → `null` (PUT replaces the field). */
export const RbacDescription = (): PropertyDecorator =>
  applyDecorators(
    Transform(({ value }: { value: unknown }) => {
      if (value === undefined || value === null) return null;
      if (typeof value !== 'string') return value;
      const trimmed = value.trim();
      return trimmed === '' ? null : trimmed;
    }),
    IsOptional(),
    IsString(),
    MaxLength(RBAC_DESCRIPTION_MAX),
  );
