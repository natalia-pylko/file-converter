import { MailMessage, MailService } from '@/core/mail/mail.service';

/** Remembers letters instead of sending them; can fail once to test the 503 path. */
export class FakeMailService extends MailService {
  readonly sent: MailMessage[] = [];
  /** The next send() rejects, like an SMTP server that is down. */
  failNext = false;

  /** Between tests of one app: no letters, no planned failure. */
  reset(): void {
    this.sent.length = 0;
    this.failNext = false;
  }

  send(message: MailMessage): Promise<void> {
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(
        Object.assign(new Error('SMTP is down (fake)'), { code: 'ECONNECTION' }),
      );
    }
    this.sent.push(message);
    return Promise.resolve();
  }

  lastLetter(): MailMessage {
    const letter = this.sent.at(-1);
    if (!letter) {
      throw new Error('No letter was sent');
    }
    return letter;
  }

  /** The 6-digit code from the last OTP letter. */
  lastOtp(): string {
    return this.extract(/code: (\d{6})/);
  }

  /** The token from the `#token=` fragment of the last magic link letter. */
  lastToken(): string {
    return this.extract(/#token=([A-Za-z0-9_-]{43})/);
  }

  /** The `attemptId.secret` token from the last login magic link letter. */
  lastLoginToken(): string {
    return this.extract(/#token=([0-9a-f-]{36}\.[A-Za-z0-9_-]{43})/);
  }

  private extract(pattern: RegExp): string {
    const match = pattern.exec(this.lastLetter().text);
    if (!match) {
      throw new Error(`Secret not found in the letter: ${pattern}`);
    }
    return match[1];
  }
}
