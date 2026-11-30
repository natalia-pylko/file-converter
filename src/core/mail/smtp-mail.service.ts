import { Injectable } from '@nestjs/common';
import { createTransport, Transporter } from 'nodemailer';

import { ConfigService } from '@/core/config/config.service';

import { MailMessage, MailService } from './mail.service';

/** Fail fast instead of hanging the request when the SMTP server does not answer. */
const SMTP_TIMEOUT_MS = 10_000;

@Injectable()
export class SmtpMailService extends MailService {
  private readonly transporter: Transporter;
  private readonly from: string;

  constructor(config: ConfigService) {
    super();

    const user = config.get('SMTP_USER');
    this.from = config.get('SMTP_FROM');
    this.transporter = createTransport({
      host: config.get('SMTP_HOST'),
      port: Number(config.get('SMTP_PORT')),
      secure: String(config.get('SMTP_SECURE')) === 'true',
      // Mailpit takes letters without auth; an empty SMTP_USER means "no auth".
      auth: user ? { user, pass: config.get('SMTP_PASSWORD') } : undefined,
      connectionTimeout: SMTP_TIMEOUT_MS,
      greetingTimeout: SMTP_TIMEOUT_MS,
      socketTimeout: SMTP_TIMEOUT_MS,
    });
  }

  /** Errors are not caught here: the caller turns them into 503. The letter is never logged. */
  async send(message: MailMessage): Promise<void> {
    await this.transporter.sendMail({ from: this.from, ...message });
  }
}
