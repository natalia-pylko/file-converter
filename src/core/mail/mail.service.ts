export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Mail contract and DI token. An abstract class, not an interface: interfaces disappear at runtime,
 * and Nest needs a real value to look the provider up. MailModule binds it to SmtpMailService;
 * e2e tests replace it with a fake via overrideProvider(MailService).
 */
export abstract class MailService {
  /** Rejects if the letter could not be handed to the mail server; callers decide what to do. */
  abstract send(message: MailMessage): Promise<void>;
}
