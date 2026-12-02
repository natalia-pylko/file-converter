import { PickType } from '@nestjs/swagger';

import { RegisterDto } from './register.dto';

/** The email of a pending registration; validated and normalized exactly as in register. */
export class ResendDto extends PickType(RegisterDto, ['email'] as const) {}
