import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { isRestrictViolation, isUniqueViolation } from '@/core/database/postgres-errors';

import { GRANTS_ROLE_FK } from '../../entities/grant.entity';
import { Role, ROLES_NAME_UNIQUE } from '../../entities/role.entity';
import { RESERVED_ROLE_NAMES } from '../../rbac.constants';
import { USER_ROLES_ROLE_FK } from '../../entities/user-role.entity';
import { RoleBodyDto } from './dto/role-body.dto';
import { RoleDto } from './dto/role.dto';
import { PolicyChangeRunner } from '../common/policy-change.runner';
import {
  RbacInUseException,
  RbacNameTakenException,
  RbacReservedNameException,
  RbacRoleNotFoundException,
} from '../common/rbac-admin.exceptions';

@Injectable()
export class RbacRolesService {
  constructor(
    @InjectRepository(Role) private readonly roles: Repository<Role>,
    private readonly runner: PolicyChangeRunner,
  ) {}

  async list(): Promise<RoleDto[]> {
    const roles = await this.roles.find({ order: { name: 'ASC' } });
    return roles.map((role) => RoleDto.from(role));
  }

  create(body: RoleBodyDto): Promise<RoleDto> {
    return this.runChange(async () => {
      const role = await this.roles.save(
        this.roles.create({ name: body.name, description: body.description ?? null }),
      );
      return RoleDto.from(role);
    });
  }

  replace(id: string, body: RoleBodyDto): Promise<RoleDto> {
    return this.runChange(async () => {
      const role = await this.findOrFail(id);
      if (RESERVED_ROLE_NAMES.includes(role.name) && body.name !== role.name) {
        throw new RbacReservedNameException();
      }
      role.name = body.name;
      role.description = body.description ?? null;
      return RoleDto.from(await this.roles.save(role));
    });
  }

  remove(id: string): Promise<void> {
    return this.runChange(async () => {
      if (RESERVED_ROLE_NAMES.includes((await this.findOrFail(id)).name)) {
        throw new RbacReservedNameException();
      }
      // RESTRICT on grants and user_roles: a role in use is never silently unassigned.
      await this.roles.delete({ id });
    });
  }

  private async findOrFail(id: string): Promise<Role> {
    const role = await this.roles.findOneBy({ id });
    if (!role) throw new RbacRoleNotFoundException();
    return role;
  }

  /** PG errors are translated outside the transaction: after one, it accepts no more queries. */
  private async runChange<T>(change: () => Promise<T>): Promise<T> {
    try {
      return await this.runner.run(change);
    } catch (error) {
      if (isUniqueViolation(error, ROLES_NAME_UNIQUE)) throw new RbacNameTakenException();
      if (
        isRestrictViolation(error, GRANTS_ROLE_FK) ||
        isRestrictViolation(error, USER_ROLES_ROLE_FK)
      ) {
        throw new RbacInUseException();
      }
      throw error;
    }
  }
}
