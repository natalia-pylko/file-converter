import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';

/** Connection to the S3 backend; without keys the SDK takes them from the server role. */
@Injectable()
export class S3Settings {
  readonly endpoint?: string;
  readonly region: string;
  readonly bucket: string;
  readonly forcePathStyle: boolean;
  readonly requestTimeoutMs: number;
  readonly failStartOnMisconfiguration: boolean;
  // Private fields stay out of JSON.stringify and util.inspect.
  readonly #accessKeyId: string;
  readonly #secretAccessKey: string;

  constructor(config: ConfigService) {
    this.endpoint = config.get('S3_ENDPOINT');
    this.region = config.get('S3_REGION');
    this.bucket = config.get('S3_BUCKET') ?? '';
    this.forcePathStyle = config.get('S3_FORCE_PATH_STYLE');
    this.requestTimeoutMs = config.get('S3_REQUEST_TIMEOUT_MS');
    this.failStartOnMisconfiguration = config.get('NODE_ENV') === 'production';
    this.#accessKeyId = config.get('S3_ACCESS_KEY_ID') ?? '';
    this.#secretAccessKey = config.get('S3_SECRET_ACCESS_KEY') ?? '';
  }

  get credentials(): { accessKeyId: string; secretAccessKey: string } | undefined {
    if (!this.#accessKeyId) return undefined;
    return { accessKeyId: this.#accessKeyId, secretAccessKey: this.#secretAccessKey };
  }
}
