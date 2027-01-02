import { BadRequestException, PipeTransform } from '@nestjs/common';

const DELETION_KEY = /^[0-9a-f]{32}$/;

export const deletionKeyMessage = (header: string): string =>
  `${header} must be 32 lowercase hex characters`;

/** A header carrying a deletion job id. A repeated header arrives joined by ", " and fails the format. */
export class DeletionKeyPipe implements PipeTransform<unknown, string> {
  constructor(private readonly header: string) {}

  transform(value: unknown): string {
    if (typeof value !== 'string' || !DELETION_KEY.test(value)) {
      throw new BadRequestException([deletionKeyMessage(this.header)]);
    }
    return value;
  }
}
