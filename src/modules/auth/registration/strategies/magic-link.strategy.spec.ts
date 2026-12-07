import { ConfirmationMethod } from '@/modules/auth/email-challenge/confirmation-method.enum';
import { RegistrationSettings } from '@/modules/auth/registration/registration-settings';

import { MagicLinkStrategy } from './magic-link.strategy';

describe('MagicLinkStrategy', () => {
  const settings = { confirmUrl: 'http://localhost:5174/confirm-email' } as RegistrationSettings;
  const strategy = new MagicLinkStrategy(settings);

  it('is the magic_link method and generates a 43-char URL-safe token', () => {
    expect(strategy.method).toBe(ConfirmationMethod.MagicLink);
    expect(strategy.generateSecret()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('puts the token into the link fragment (#token=), not the query', () => {
    const letter = strategy.buildEmail('user@example.com', 'abc_DEF-123');

    expect(letter.to).toBe('user@example.com');
    expect(letter.text).toContain('http://localhost:5174/confirm-email#token=abc_DEF-123');
    expect(letter.text).not.toContain('?token=');
    expect(letter.text).toContain('10 minutes');
  });
});
