import { Module } from '@nestjs/common';

import { MailService } from './mail.service';
import { SmtpMailService } from './smtp-mail.service';

/** Consumers inject MailService (the contract); SMTP is the only implementation for now. */
@Module({
  providers: [{ provide: MailService, useClass: SmtpMailService }],
  exports: [MailService],
})
export class MailModule {}
