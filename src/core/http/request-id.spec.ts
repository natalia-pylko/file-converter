import { resolveRequestId } from './request-id';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('resolveRequestId', () => {
  it('keeps a safe id sent by the client', () => {
    expect(resolveRequestId('frontend-42_abc')).toBe('frontend-42_abc');
    expect(resolveRequestId(['first-id', 'second-id'])).toBe('first-id');
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['with a newline (log injection)', 'abc\nPOST /admin 200'],
    ['with spaces', 'a b'],
    ['too long', 'a'.repeat(65)],
  ])('generates a UUID when the header is %s', (_case, header) => {
    expect(resolveRequestId(header)).toMatch(UUID);
  });
});
