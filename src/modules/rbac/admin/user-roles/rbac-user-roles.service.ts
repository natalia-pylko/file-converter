import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { UserStatus } from '@/modules/users/user-status.enum';
import { UsersService } from '@/modules/users/users.service';

import { Role } from '../../entities/role.entity';
import { UserRole } from '../../entities/user-role.entity';
import { UserRolesDto } from './dto/user-roles.dto';
import { PolicyChangeRunner } from '../common/policy-change.runner';
import {
  RbacRoleNotFoundException,
  RbacUserBeingDeletedException,
  RbacUserNotFoundException,
} from '../common/rbac-admin.exceptions';

// No @Transactional here: only the runner opens it (and serializes admins on the version row).
@Injectable()
export class RbacUserRolesService {
  constructor(
    private readonly users: UsersService,
    @InjectRepository(Role) private readonly roles: Repository<Role>,
    @InjectRepository(UserRole) private readonly userRoles: Repository<UserRole>,
    private readonly runner: PolicyChangeRunner,
  ) {}

  async get(userId: string): Promise<UserRolesDto> {
    await this.findUser(userId);
    return UserRolesDto.of(userId, await this.roleIdsOf(userId));
  }

  /** Course: replaces the whole list; the runner rejects removing the last active manager. */
  replace(userId: string, roleIds: string[]): Promise<UserRolesDto> {
    return this.runner.run(async () => {
      // Read under the policy lock: user deletion takes the same lock first.
      const { status } = await this.findUser(userId);
      if (status === UserStatus.Deleting || status === UserStatus.Deleted) {
        throw new RbacUserBeingDeletedException();
      }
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

  private async findUser(userId: string) {
    const user = await this.users.findStatusById(userId);
    if (!user) throw new RbacUserNotFoundException();
    return user;
  }

  private async roleIdsOf(userId: string): Promise<string[]> {
    const rows = await this.userRoles.find({ where: { userId }, select: { roleId: true } });
    return rows.map((row) => row.roleId);
  }
}
