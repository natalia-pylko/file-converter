export const DISPLAY_NAME_MAX_CODE_POINTS = 80;

/** C0 and C1 control characters: invisible, they break logs and layouts. */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F]/u;

/** Course 3.1.5: trim Unicode whitespace, then NFC, so "é" typed two ways is one name. */
export function normalizeDisplayName(value: string): string {
  return value.trim().normalize('NFC');
}

/** Length in code points, like Postgres `char_length`: an emoji counts once. */
export function isValidDisplayName(value: string): boolean {
  const length = [...value].length;
  return length >= 1 && length <= DISPLAY_NAME_MAX_CODE_POINTS && !CONTROL_CHARACTERS.test(value);
}
