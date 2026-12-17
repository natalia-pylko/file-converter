import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import { KeyedHmac } from '@/core/crypto/keyed-hmac';

/** HMAC, not argon2: deterministic so a link can be looked up; the key stops brute-forcing 10^6 codes. */
@Injectable()
export class ConfirmationSecretService extends KeyedHmac {
  constructor(config: ConfigService) {
    super(config.get('CONFIRMATION_HMAC_SECRET'));
  }
}
