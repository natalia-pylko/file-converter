import { ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { isUniqueViolation } from '@/core/database/postgres-errors';

import { User, USERS_EMAIL_UNIQUE } from './user.entity';

export type CreateUserData = Pick<User, 'email' | 'passwordHash' | 'status'>;

/** The only place that writes to the `users` table. */
@Injectable()
export class UsersService {
  constructor(@InjectRepository(User) private readonly users: Repository<User>) {}

  /**
   * Inserts a user. No `findOne` pre-check: two concurrent requests would both pass it.
   * The UNIQUE constraint decides, and its violation becomes 409.
   */
  async create(data: CreateUserData): Promise<User> {
    try {
      return await this.users.save(this.users.create(data));
    } catch (error) {
      if (isUniqueViolation(error, USERS_EMAIL_UNIQUE)) {
        throw new ConflictException('Email is already registered');
      }
      throw error;
    }
  }
}
