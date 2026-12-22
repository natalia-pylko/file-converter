import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';
import { KeyedHmac } from '@/core/crypto/keyed-hmac';

/** Own key: a leaked key of another flow does not open deletion codes. */
@Injectable()
export class DeletionSecretService extends KeyedHmac {
  constructor(config: ConfigService) {
    super(config.get('DELETION_CHALLENGE_HMAC_KEY'));
  }
}
