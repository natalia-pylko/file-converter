import { BadRequestException } from '@nestjs/common';

import { isValidDisplayName, normalizeDisplayName } from '../common/normalize-display-name';
import {
  Q_DISPLAY_NAME_MESSAGE,
  Q_EMAIL_MESSAGE,
  Q_ID_MESSAGE,
  SEARCH_PAIR_MESSAGE,
} from './user-list.constants';
import type { UserListSearch, UserListSearchField } from './user-list.types';

interface SearchRule {
  normalize: (q: string) => string;
  isValid: (q: string) => boolean;
  message: string;
}

/** Shorter prefixes match too much of the table. */
const MIN_PREFIX_CODE_POINTS = 3;

const SEARCH_RULES: Record<UserListSearchField, SearchRule> = {
  id: {
    // ASCII only: toLowerCase() would turn the Kelvin sign into a valid "k".
    normalize: (q) => q.replace(/[A-Z]/g, (letter) => letter.toLowerCase()),
    isValid: (q) => /^[a-z0-9_-]{1,128}$/.test(q),
    message: Q_ID_MESSAGE,
  },
  email: {
    normalize: (q) => q.trim().toLowerCase(),
    isValid: (q) => /^[\x21-\x7E]{3,254}$/.test(q),
    message: Q_EMAIL_MESSAGE,
  },
  displayName: {
    normalize: normalizeDisplayName,
    isValid: (q) => [...q].length >= MIN_PREFIX_CODE_POINTS && isValidDisplayName(q),
    message: Q_DISPLAY_NAME_MESSAGE,
  },
};

/** Both or neither; `q` follows the rules of the chosen field. */
export function normalizeSearch(
  searchBy: UserListSearchField | undefined,
  q: string | undefined,
): UserListSearch | null {
  if (searchBy === undefined && q === undefined) return null;
  if (searchBy === undefined || q === undefined) {
    throw new BadRequestException([SEARCH_PAIR_MESSAGE]);
  }
  const rule = SEARCH_RULES[searchBy];
  const normalized = rule.normalize(q);
  if (!rule.isValid(normalized)) throw new BadRequestException([rule.message]);
  return { by: searchBy, q: normalized };
}
