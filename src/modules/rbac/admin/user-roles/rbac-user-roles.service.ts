import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { User } from '@/modules/users/user.entity';

import { Role } from '../../entities/role.entity';
import { UserRole } from '../../entities/user-role.entity';
import { UserRolesDto } from './dto/user-roles.dto';
import { PolicyChangeRunner } from '../common/policy-change.runner';
import {
  RbacRoleNotFoundException,
  RbacUserNotFoundException,
} from '../common/rbac-admin.exceptions';

// No @Transactional here: only the runner opens it (and serializes admins on the version row).
@Injectable()
export class RbacUserRolesService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Role) private readonly roles: Repository<Role>,
    @InjectRepository(UserRole) private readonly userRoles: Repository<UserRole>,
    private readonly runner: PolicyChangeRunner,
  ) {}

  async get(userId: string): Promise<UserRolesDto> {
    await this.assertUser(userId);
    return UserRolesDto.of(userId, await this.roleIdsOf(userId));
  }

  /** Course: replaces the whole list; the runner rejects removing the last active manager. */
  replace(userId: string, roleIds: string[]): Promise<UserRolesDto> {
    return this.runner.run(async () => {
      await this.assertUser(userId);
      if (
        roleIds.length > 0 &&
        (await this.roles.countBy({ id: In(roleIds) })) !== roleIds.length
      ) {
        throw new RbacRoleNotFoundException();
      }
      await this.userRoles.delete({ userId });
      if (roleIds.length > 0) {
        await this.userRoles.insert(roleIds.map((roleId) => ({ userId, roleId })));
      }
      return UserRolesDto.of(userId, roleIds);
    });
  }

  private async assertUser(userId: string): Promise<void> {
    if (!(await this.users.existsBy({ id: userId }))) throw new RbacUserNotFoundException();
  }

  private async roleIdsOf(userId: string): Promise<string[]> {
    const rows = await this.userRoles.find({ where: { userId }, select: { roleId: true } });
    return rows.map((row) => row.roleId);
  }
}
