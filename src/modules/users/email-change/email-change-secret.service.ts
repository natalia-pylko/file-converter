import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import { KeyedHmac } from '@/core/crypto/keyed-hmac';

/** Own key (course 3.1.5, 1.1): a leaked login or registration key does not open email change codes. */
@Injectable()
export class EmailChangeSecretService extends KeyedHmac {
  constructor(config: ConfigService) {
    super(config.get('EMAIL_CHANGE_HMAC_KEY'));
  }
}
