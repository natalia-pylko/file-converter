import { randomBytes } from 'node:crypto';

/** 128 random bits; never the file name or the user id (course 3.1.5 §1.3.4 step 6). */
export function generatePhotoKey(): string {
  return randomBytes(16).toString('hex');
}
