import { MAILPIT_URL } from './env';

interface MailpitSearch {
  messages: { ID: string }[];
}

/** Polls Mailpit until a letter to `email` arrives; returns its plain text. */
export async function waitForLetterText(email: string, timeoutMs = 10_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  const query = encodeURIComponent(`to:"${email}"`);
  while (Date.now() < deadline) {
    const search = (await (
      await fetch(`${MAILPIT_URL}/api/v1/search?query=${query}`)
    ).json()) as MailpitSearch;
    const [latest] = search.messages;
    if (latest) {
      const message = (await (
        await fetch(`${MAILPIT_URL}/api/v1/message/${latest.ID}`)
      ).json()) as {
        Text: string;
      };
      return message.Text;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`No letter for the scenario user arrived in ${timeoutMs} ms`);
}

/** Same patterns as the app's letters (see test/support/fake-mail.service.ts). */
export function extractOtp(text: string): string {
  return extract(text, /code: (\d{6})/);
}

export function extractMagicToken(text: string): string {
  return extract(text, /#token=([A-Za-z0-9_-]{43})/);
}

/** Login and email change links carry `<id>.<secret>`. */
export function extractIdToken(text: string): string {
  return extract(text, /#token=([0-9a-f-]{36}\.[A-Za-z0-9_-]{43})/);
}

function extract(text: string, pattern: RegExp): string {
  const match = pattern.exec(text);
  if (!match) {
    throw new Error(`Secret not found in the letter: ${pattern}`);
  }
  return match[1];
}
