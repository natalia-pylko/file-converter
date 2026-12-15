import type { User } from './user.entity';

/** What the profile read selects: exactly the columns of the safe profile. */
export type ProfileRow = Pick<
  User,
  'id' | 'email' | 'displayName' | 'photoKey' | 'status' | 'createdAt' | 'updatedAt'
>;

/** What the photo read selects. */
export type PhotoRef = Pick<User, 'id' | 'status' | 'photoKey'>;
