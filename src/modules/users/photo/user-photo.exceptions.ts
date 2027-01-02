import {
  BadRequestException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';

import { codedErrorBody } from '@/core/http/errors/error-response.dto';

/** Why a photo was rejected; logged, never sent (one message for every cause). */
export type InvalidPhotoReason =
  | 'multipart'
  | 'corrupt'
  | 'animated'
  | 'dimensions'
  | 'output_too_large';

/** 400: broken multipart or an image that cannot be decoded or normalized within the limits. */
export class InvalidPhotoException extends BadRequestException {
  /** `cause`: the decoder's error, kept for debugging; the body never carries it. */
  constructor(
    readonly reason: InvalidPhotoReason = 'corrupt',
    cause?: unknown,
  ) {
    super(
      codedErrorBody(
        400,
        'Bad Request',
        'Send one JPEG, PNG or WebP image of 64x64 to 4096x4096 pixels in the field "file"',
        'photo_invalid',
      ),
      { cause },
    );
  }
}

/** 413: the file is over 5 MiB; reading stopped at the limit. */
export class PhotoTooLargeException extends PayloadTooLargeException {
  constructor() {
    super(codedErrorBody(413, 'Payload Too Large', 'The photo is over 5 MiB', 'photo_too_large'));
  }
}

/** 415: not JPEG, PNG or WebP, or the declared type does not match the content. */
export class UnsupportedPhotoTypeException extends UnsupportedMediaTypeException {
  constructor() {
    super(
      codedErrorBody(
        415,
        'Unsupported Media Type',
        'Only JPEG, PNG and WebP photos are accepted',
        'photo_type_unsupported',
      ),
    );
  }
}

/** 503: the new object could not be written; the profile is unchanged. */
export class PhotoStorageUnavailableException extends ServiceUnavailableException {
  constructor() {
    super(
      codedErrorBody(
        503,
        'Service Unavailable',
        'The photo cannot be stored right now, try again later',
        'photo_storage_unavailable',
      ),
    );
  }
}
