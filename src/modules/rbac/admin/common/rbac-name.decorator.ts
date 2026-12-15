import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsString,
  Matches,
} from 'class-validator';

import { RBAC_ACTIONS_MAX, RBAC_NAME_MESSAGE, RBAC_NAME_PATTERN } from './rbac-admin.constants';

const normalize = (value: unknown): unknown =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

/** Trim + lower-case before the check: `' Editors '` is the name `editors`. */
export const RbacName = (): PropertyDecorator =>
  applyDecorators(
    Transform(({ value }: { value: unknown }) => normalize(value)),
    IsString(),
    Matches(RBAC_NAME_PATTERN, { message: `$property ${RBAC_NAME_MESSAGE}` }),
  );

/** Normalized first, so `['Read', 'read']` is a duplicate (400). `min` 0 allows an empty list. */
export const RbacNames = (min: number): PropertyDecorator =>
  applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      Array.isArray(value) ? value.map(normalize) : value,
    ),
    IsArray(),
    ArrayMinSize(min),
    ArrayMaxSize(RBAC_ACTIONS_MAX),
    ArrayUnique(),
    IsString({ each: true }),
    Matches(RBAC_NAME_PATTERN, {
      each: true,
      message: `each value in $property ${RBAC_NAME_MESSAGE}`,
    }),
  );
