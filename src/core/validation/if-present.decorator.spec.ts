import { plainToInstance } from 'class-transformer';
import { IsString, MinLength, validate } from 'class-validator';

import { IfPresent } from './if-present.decorator';

class Sample {
  @IfPresent()
  @IsString()
  @MinLength(1)
  name?: string;
}

const errorsOf = (plain: object) => validate(plainToInstance(Sample, plain));

describe('IfPresent', () => {
  it('skips the checks when the key is missing', async () => {
    expect(await errorsOf({})).toHaveLength(0);
  });

  it('skips them for an explicit undefined too', async () => {
    expect(await errorsOf({ name: undefined })).toHaveLength(0);
  });

  it('checks null', async () => {
    expect(await errorsOf({ name: null })).toHaveLength(1);
  });

  it("checks ''", async () => {
    expect(await errorsOf({ name: '' })).toHaveLength(1);
  });
});
