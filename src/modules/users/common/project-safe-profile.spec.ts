import { UserStatus } from '../user-status.enum';
import type { ProfileRow } from '../users.types';
import { hasVisiblePhoto, projectSafeProfile } from './project-safe-profile';

const BASE = 'https://api.example.com';

const row = (overrides: Partial<ProfileRow> = {}): ProfileRow => ({
  id: '0b9f6c1e-3d2a-4f5b-8c7d-1e2f3a4b5c6d',
  email: 'user@example.com',
  displayName: 'Ana',
  photoKey: 'k1.webp',
  status: UserStatus.Active,
  createdAt: new Date('2026-12-01T10:00:00.000Z'),
  updatedAt: new Date('2026-12-02T10:00:00.000Z'),
  ...overrides,
});

describe('projectSafeProfile', () => {
  it('returns exactly the seven fields, email unmasked', () => {
    const profile = projectSafeProfile(row(), BASE);

    expect(Object.keys(profile).sort()).toEqual([
      'createdAt',
      'displayName',
      'email',
      'id',
      'photoUrl',
      'status',
      'updatedAt',
    ]);
    expect(profile.email).toBe('user@example.com');
    expect(profile.photoUrl).toBe(
      `${BASE}/users/${profile.id}/photo?v=${profile.updatedAt.getTime()}`,
    );
  });

  it('copies nothing else, even if the input carries extra fields', () => {
    const leaky = {
      ...row(),
      passwordHash: '$argon2id$secret',
      roles: ['admin'],
      deletionJob: 'j1',
    } as ProfileRow;

    const json = JSON.stringify(projectSafeProfile(leaky, BASE));

    expect(json).not.toContain('argon2id');
    expect(json).not.toContain('admin');
    expect(json).not.toContain('deletionJob');
    expect(json).not.toContain('photoKey');
    expect(json).not.toContain('k1.webp');
  });

  it('displayName is null when not set (also for undefined)', () => {
    expect(projectSafeProfile(row({ displayName: null }), BASE).displayName).toBeNull();
    expect(
      projectSafeProfile(row({ displayName: undefined as unknown as null }), BASE).displayName,
    ).toBeNull();
  });

  it('dates serialize as RFC 3339 UTC', () => {
    const json = JSON.parse(JSON.stringify(projectSafeProfile(row(), BASE))) as Record<
      string,
      unknown
    >;
    expect(json.createdAt).toBe('2026-12-01T10:00:00.000Z');
    expect(json.updatedAt).toBe('2026-12-02T10:00:00.000Z');
  });
});

describe('hasVisiblePhoto / photoUrl by status', () => {
  it.each([
    [UserStatus.Pending, 'k.webp', true],
    [UserStatus.Active, 'k.webp', true],
    [UserStatus.Blocked, 'k.webp', true],
    [UserStatus.Deleting, 'k.webp', false],
    [UserStatus.Deleted, 'k.webp', false],
    [UserStatus.Active, null, false],
    [UserStatus.Active, '', false],
    [UserStatus.Active, undefined, false],
  ])('status %s, key %j → visible: %s', (status, photoKey, visible) => {
    expect(hasVisiblePhoto(status, photoKey)).toBe(visible);
    const profile = projectSafeProfile(row({ status, photoKey: photoKey as string | null }), BASE);
    expect(profile.photoUrl === null).toBe(!visible);
  });
});
