import { BadRequestException } from '@nestjs/common';

export const EMPTY_BODY_MESSAGE = 'the request takes no body';

/** The client cannot pick the method or the address: a body is an error, not silently ignored. */
export function assertEmptyBody(body: unknown): void {
  const isEmpty =
    body === undefined ||
    body === null ||
    (typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 0);
  if (!isEmpty) {
    throw new BadRequestException([EMPTY_BODY_MESSAGE]);
  }
}
