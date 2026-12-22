import { resolveRouteAccess } from './resolve-route-access';

const read = { permission: 'users', action: 'read' };
const receipt = { header: 'deletion-receipt' };

describe('resolveRouteAccess', () => {
  it('public', () => {
    expect(resolveRouteAccess({ isPublic: true })).toEqual({ kind: 'public' });
  });

  it('protected by one permission@action pair', () => {
    expect(resolveRouteAccess({ requirement: read })).toEqual({
      kind: 'protected',
      requirement: read,
    });
  });

  it('receipt alone', () => {
    expect(resolveRouteAccess({ receipt })).toEqual({
      kind: 'receipt',
      header: 'deletion-receipt',
      requirement: undefined,
    });
  });

  it('receipt with a pair for calls without the header', () => {
    expect(resolveRouteAccess({ receipt, requirement: read })).toEqual({
      kind: 'receipt',
      header: 'deletion-receipt',
      requirement: read,
    });
  });

  it('no declaration is invalid, never public', () => {
    expect(resolveRouteAccess({})).toEqual({ kind: 'invalid', problem: 'missing' });
  });

  it.each([
    ['a pair', { isPublic: true, requirement: read }],
    ['a receipt', { isPublic: true, receipt }],
  ])('public with %s is invalid', (_, metadata) => {
    expect(resolveRouteAccess(metadata)).toEqual({
      kind: 'invalid',
      problem: 'public_with_other',
    });
  });

  it('accepts dots, dashes and underscores of the RBAC format', () => {
    const requirement = { permission: 'files.v2', action: 'read-any_x' };
    expect(resolveRouteAccess({ requirement })).toEqual({ kind: 'protected', requirement });
  });

  it.each([
    ['uppercase', { permission: 'Users', action: 'read' }],
    ['a space', { permission: 'users', action: 'read any' }],
    ['empty', { permission: '', action: 'read' }],
    ['a leading digit', { permission: '1users', action: 'read' }],
    ['65 characters', { permission: 'u'.repeat(65), action: 'read' }],
  ])('a permission name with %s is invalid', (_, requirement) => {
    expect(resolveRouteAccess({ requirement })).toEqual({
      kind: 'invalid',
      problem: 'bad_permission_name',
    });
  });

  it.each([
    ['empty', ''],
    ['a space', 'deletion receipt'],
    ['an underscore', 'deletion_receipt'],
    ['65 characters', 'r'.repeat(65)],
  ])('a receipt header name with %s is invalid', (_, header) => {
    expect(resolveRouteAccess({ receipt: { header } })).toEqual({
      kind: 'invalid',
      problem: 'bad_receipt_header',
    });
  });

  it('a replay header stays in the requirement of a protected route', () => {
    const requirement = { ...read, replayHeader: 'idempotency-key' };
    expect(resolveRouteAccess({ requirement })).toEqual({ kind: 'protected', requirement });
  });

  it.each([
    ['empty', ''],
    ['uppercase', 'Idempotency-Key'],
    ['a space', 'idempotency key'],
    ['65 characters', 'r'.repeat(65)],
  ])('a replay header name with %s is invalid', (_, replayHeader) => {
    expect(resolveRouteAccess({ requirement: { ...read, replayHeader } })).toEqual({
      kind: 'invalid',
      problem: 'bad_replay_header',
    });
  });

  it('a replay header next to a receipt is invalid: one way in without a session per route', () => {
    expect(
      resolveRouteAccess({ receipt, requirement: { ...read, replayHeader: 'idempotency-key' } }),
    ).toEqual({ kind: 'invalid', problem: 'bad_replay_header' });
  });

  it('a bad pair next to a receipt is invalid too', () => {
    expect(
      resolveRouteAccess({ receipt, requirement: { permission: 'Users', action: 'read' } }),
    ).toEqual({ kind: 'invalid', problem: 'bad_permission_name' });
  });
});
