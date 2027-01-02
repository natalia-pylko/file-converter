/** Rules of a confirmation attempt (code or link by email) and what follows from them. */

/** A code or link is valid for 10 minutes (course: registration 1.3.2, authentication 1.3.2). */
export const CONFIRMATION_TTL_SECONDS = 600;
/** One letter per minute per attempt. */
export const RESEND_COOLDOWN_SECONDS = 60;
/** Wrong code entries per attempt; the 5th may still be right. */
export const MAX_ATTEMPTS = 5;

/** The code or link of the last letter no longer works: TTL counts from the last send. */
export function isConfirmationExpired(lastSentAt: Date, now: Date): boolean {
  return lastSentAt.getTime() + CONFIRMATION_TTL_SECONDS * 1000 <= now.getTime();
}

/** Seconds until the next letter is allowed; 0 = now. NULL lastSentAt = the last send failed. */
export function secondsUntilResend(lastSentAt: Date | null, now: Date): number {
  if (!lastSentAt) {
    return 0;
  }
  const leftMs = lastSentAt.getTime() + RESEND_COOLDOWN_SECONDS * 1000 - now.getTime();
  return Math.max(0, Math.ceil(leftMs / 1000));
}
