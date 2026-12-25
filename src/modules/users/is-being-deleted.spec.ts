import { isBeingDeleted } from './is-being-deleted';
import { UserStatus } from './user-status.enum';

describe('isBeingDeleted', () => {
  it.each([UserStatus.Deleting, UserStatus.Deleted])('%s → true', (status) => {
    expect(isBeingDeleted(status)).toBe(true);
  });

  it.each([UserStatus.Pending, UserStatus.Active, UserStatus.Blocked, undefined])(
    '%s → false',
    (status) => {
      expect(isBeingDeleted(status)).toBe(false);
    },
  );
});
