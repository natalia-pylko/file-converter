import { ConfigService } from '@/core/config/config.service';
import { KeyedHmac } from '@/core/crypto/keyed-hmac';

import { ConfirmationSecretService } from './confirmation-secret.service';

describe('ConfirmationSecretService', () => {
  it('hashes with CONFIRMATION_HMAC_SECRET (HMAC itself: keyed-hmac.spec.ts)', () => {
    const get = jest.fn(() => 'k'.repeat(32));
    const service = new ConfirmationSecretService({ get } as unknown as ConfigService);

    expect(get).toHaveBeenCalledWith('CONFIRMATION_HMAC_SECRET');
    expect(service.hash('123456')).toBe(new KeyedHmac('k'.repeat(32)).hash('123456'));
  });
});
