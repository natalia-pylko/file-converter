import type { FactoryProvider } from '@nestjs/common';

import { LocalResultStorage } from './local-result-storage';
import { ResultStorage } from './result-storage';
import { ResultStorageSettings } from './result-storage.settings';

export const resultStorageProvider: FactoryProvider<ResultStorage> = {
  provide: ResultStorage,
  inject: [ResultStorageSettings],
  useFactory: (settings: ResultStorageSettings) => {
    switch (settings.driver) {
      case 'local':
        return new LocalResultStorage(settings);
      case 's3':
        throw new Error('S3 result storage is not implemented yet');
    }
  },
};
