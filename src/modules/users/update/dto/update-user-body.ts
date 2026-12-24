import { StrictBodyPipe } from '@/core/validation/strict-body.pipe';
import { UpdateUserDto } from './update-user.dto';

/** Explicit list, not DTO metadata: `id`, `password`, `photoUrl`, roles are always a 400. */
export const UPDATE_USER_FIELDS = ['displayName', 'email', 'status'] as const;
export const UPDATE_USER_EMPTY_MESSAGE = `body must contain 1-${UPDATE_USER_FIELDS.length} of: ${UPDATE_USER_FIELDS.join(', ')}`;

export const updateUserBodyPipe = new StrictBodyPipe(UpdateUserDto, UPDATE_USER_FIELDS, {
  emptyMessage: UPDATE_USER_EMPTY_MESSAGE,
});
