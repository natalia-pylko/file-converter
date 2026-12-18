import { findDuplicateJsonKey } from './find-duplicate-json-key';

describe('findDuplicateJsonKey', () => {
  it.each([
    ['top level', '{"a":1,"a":2}', 'a'],
    ['nested object', '{"x":{"b":1,"c":2,"b":3}}', 'b'],
    ['escaped form of the same key', '{"a":1,"\\u0061":2}', 'a'],
    ['spaces before the colon', '{ "a" : 1 , "a" : 2 }', 'a'],
    ['quote inside a key', '{"a\\"b":1,"a\\"b":2}', 'a"b'],
    ['backslash as a key', '{"\\\\":1,"\\\\":2}', '\\'],
    ['after a value ending in a backslash', '{"a":"x\\\\","a":1}', 'a'],
  ])('finds a duplicate: %s', (_case, text, key) => {
    expect(findDuplicateJsonKey(text)).toBe(key);
  });

  it.each([
    ['unique keys', '{"a":1,"b":2}'],
    ['same key in two objects of an array', '[{"a":1},{"a":2}]'],
    ['same key on two levels', '{"a":{"a":1}}'],
    ['a value equal to a key', '{"a":"a","b":"a"}'],
    ['strings inside an array', '{"a":["a","a"]}'],
    ['not an object', '"a"'],
    ['backslash before a closing quote in a value', '{"a":"x\\\\","b":1}'],
    ['braces and quotes inside strings', '{"a":"{\\"a\\":1}","b":"}"}'],
    ['deep nesting without keys', '['.repeat(1000) + ']'.repeat(1000)],
    ['empty object', '{}'],
  ])('finds nothing: %s', (_case, text) => {
    expect(findDuplicateJsonKey(text)).toBeNull();
  });

  it('leaves invalid JSON to the standard parser', () => {
    expect(findDuplicateJsonKey('{"a":1,"a')).toBeNull();
    expect(findDuplicateJsonKey('{"\\x":1,"\\x":2}')).toBeNull();
  });
});
