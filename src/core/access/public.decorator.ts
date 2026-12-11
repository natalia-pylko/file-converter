import { SetMetadata } from '@nestjs/common';

import { ROUTE_PUBLIC } from './route-access.constants';

export const Public = (): MethodDecorator => SetMetadata(ROUTE_PUBLIC, true);
