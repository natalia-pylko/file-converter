import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import { KeyedHmac } from '@/core/crypto/keyed-hmac';

/** Own key (course 1.1): a leaked registration or audit key does not open login codes. */
@Injectable()
export class LoginConfirmationSecretService extends KeyedHmac {
  constructor(config: ConfigService) {
    super(config.get('LOGIN_CHALLENGE_HMAC_KEY'));
  }
}
