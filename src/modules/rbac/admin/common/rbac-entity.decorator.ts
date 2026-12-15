import { SetMetadata } from '@nestjs/common';

import { RBAC_ENTITY } from './rbac-admin.constants';
import type { RbacEntityType } from './rbac-admin.types';

/** On an admin controller: the entity type in its audit events. */
export const RbacEntity = (type: RbacEntityType): ClassDecorator => SetMetadata(RBAC_ENTITY, type);
