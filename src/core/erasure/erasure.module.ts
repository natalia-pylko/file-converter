import { Global, Module } from '@nestjs/common';

import { UserDataCoverageCheck } from './user-data-coverage.check';
import { UserDataErasers } from './user-data-erasers';

@Global()
@Module({
  providers: [UserDataErasers, UserDataCoverageCheck],
  exports: [UserDataErasers, UserDataCoverageCheck],
})
export class ErasureModule {}
