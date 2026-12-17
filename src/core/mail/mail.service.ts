export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/** Abstract class, not an interface: it is also the DI token, and interfaces vanish at runtime. */
export abstract class MailService {
  /** Rejects if the letter could not be handed to the mail server; callers decide what to do. */
  abstract send(message: MailMessage): Promise<void>;
}
