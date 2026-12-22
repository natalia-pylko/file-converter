import { linkToken, parseLinkToken } from './link-token';

const ID = '6f1c2a4e-8b7d-4c3e-9a1f-2b3c4d5e6f70';
const SECRET = 'q3Zr1dC0b8yXnV6m2Lk9Pw4sT7aE5hJ0uF1gR2iO3pM';

describe('linkToken', () => {
  it('joins the challenge id and the secret with a dot', () => {
    expect(linkToken(ID, SECRET)).toBe(`${ID}.${SECRET}`);
  });

  it('round-trips through parseLinkToken', () => {
    expect(parseLinkToken(linkToken(ID, SECRET))).toEqual({ challengeId: ID, secret: SECRET });
  });
});
