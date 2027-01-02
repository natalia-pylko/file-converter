import { Injectable, PipeTransform } from '@nestjs/common';

import { StrictBodyPipe } from '@/core/validation/strict-body.pipe';
import { UserListQueryDto } from './dto/user-list-query.dto';
import { normalizeSearch } from './normalize-search';
import {
  UNKNOWN_PARAM_MESSAGE,
  USER_LIST_DEFAULT_LIMIT,
  USER_LIST_PARAMS,
} from './user-list.constants';
import type { UserListInput } from './user-list.types';

/** Query strings → a complete, normalized query; the cursor stays raw and is checked by the service. */
@Injectable()
export class UserListQueryPipe implements PipeTransform<unknown, Promise<UserListInput>> {
  private readonly strict = new StrictBodyPipe(UserListQueryDto, USER_LIST_PARAMS, {
    unknownMessage: UNKNOWN_PARAM_MESSAGE,
  });

  async transform(value: unknown): Promise<UserListInput> {
    const dto = await this.strict.transform(value);
    return {
      query: {
        limit: dto.limit === undefined ? USER_LIST_DEFAULT_LIMIT : Number(dto.limit),
        sort: dto.sort ?? 'createdAt',
        order: dto.order ?? 'desc',
        status: dto.status ?? null,
        search: normalizeSearch(dto.searchBy, dto.q),
      },
      cursor: dto.cursor ?? null,
    };
  }
}
