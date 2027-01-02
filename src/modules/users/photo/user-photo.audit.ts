import { Injectable, Logger } from '@nestjs/common';

import type { PhotoDependency, PhotoLogFields, PhotoRejection } from './user-photo.types';

/** Course 3.1.5 §1.5: upload, replacement and clearing, without file content or the object key. */
@Injectable()
export class UserPhotoAudit {
  private readonly logger = new Logger('Users');

  uploaded(replaced: boolean, fields: PhotoLogFields): void {
    this.logger.log({
      message: `Photo ${replaced ? 'replaced' : 'uploaded'}: ${fields.operation}`,
      event: replaced ? 'users_photo_replaced' : 'users_photo_uploaded',
      result: 'ok',
      ...fields,
    });
  }

  cleared(changed: boolean, fields: PhotoLogFields): void {
    this.logger.log({
      message: `Photo ${changed ? 'cleared' : 'already empty'}: ${fields.operation}`,
      event: changed ? 'users_photo_cleared' : 'users_photo_clear_noop',
      result: changed ? 'ok' : 'noop',
      ...fields,
    });
  }

  rejected(reason: PhotoRejection, fields: PhotoLogFields): void {
    this.logger.warn({
      message: `Photo change rejected (${reason}): ${fields.operation}`,
      event: 'users_photo_rejected',
      result: reason,
      ...fields,
    });
  }

  unavailable(dependency: PhotoDependency, fields: PhotoLogFields): void {
    this.logger.error({
      message: `Photo change unavailable: ${dependency} on ${fields.operation}`,
      event: 'users_photo_unavailable',
      result: 'unavailable',
      dependency,
      ...fields,
    });
  }

  /** The new object stays until the orphan scan; its key is not logged. */
  discardFailed(fields: PhotoLogFields & { errorCode: string }): void {
    this.logger.warn({
      message: `New photo object not removed after a failed change: ${fields.operation}`,
      event: 'users_photo_discard_failed',
      result: 'left_for_orphan_scan',
      ...fields,
    });
  }
}
