import { BadRequestException } from '@nestjs/common';

import { codedErrorBody } from '@/core/http/errors/error-response.dto';

import type { CursorProblem } from './cursor/user-list-cursor.types';

/** 400 with one body for every cause: details would help to forge a cursor. `problem` is for the log. */
export class InvalidCursorException extends BadRequestException {
  constructor(readonly problem: CursorProblem) {
    super(
      codedErrorBody(
        400,
        'Bad Request',
        'The cursor is invalid or expired, start from the first page',
        'invalid_cursor',
      ),
    );
  }
}
