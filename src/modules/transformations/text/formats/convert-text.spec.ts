import { convertText } from './convert-text';
import { TEXT_FORMATS } from './text-format.constants';
import type { TextFormat } from './text-format.types';

const LIMIT = 50 * 1024 * 1024;

const convert = (source: TextFormat, target: TextFormat, text: string, limit = LIMIT): string =>
  convertText(source, target, Buffer.from(text), limit).toString('utf8');

const failure = (source: TextFormat, target: TextFormat, text: string, limit = LIMIT): unknown => {
  try {
    convertText(source, target, Buffer.from(text), limit);
  } catch (error) {
    return (error as { code?: unknown }).code;
  }
  return 'no error';
};

const xml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>\n${body}\n`;

describe('convertText', () => {
  describe('all twelve directions on one table with Unicode', () => {
    const TABLE: Record<TextFormat, string> = {
      csv: 'name,age\nАнна 🙂,030\n"O""Neil, Li",\n',
      json: '[{"name":"Анна 🙂","age":"030"},{"name":"O\\"Neil, Li","age":""}]',
      xml: xml(
        '<rows><row><field name="name">Анна 🙂</field><field name="age">030</field></row>' +
          '<row><field name="name">O&quot;Neil, Li</field><field name="age"/></row></rows>',
      ),
      yaml: `- name: Анна 🙂\n  age: '030'\n- name: O"Neil, Li\n  age: ''\n`,
    };
    // XML ↔ JSON/YAML keeps the tree of the document, not the table.
    const TREE = {
      json: '{"rows":{"row":[{"field":[{"@name":"name","#text":"Анна 🙂"},{"@name":"age","#text":"030"}]},{"field":[{"@name":"name","#text":"O\\"Neil, Li"},{"@name":"age"}]}]}}',
    };

    it.each([
      ['csv', 'json'],
      ['csv', 'xml'],
      ['csv', 'yaml'],
      ['json', 'csv'],
      ['json', 'yaml'],
      ['xml', 'csv'],
      ['yaml', 'csv'],
      ['yaml', 'json'],
    ] as const)('%s → %s', (source, target) => {
      expect(convert(source, target, TABLE[source])).toBe(TABLE[target]);
    });

    it('xml → json, json → xml', () => {
      expect(convert('xml', 'json', TABLE.xml)).toBe(TREE.json);
      expect(convert('json', 'xml', TREE.json)).toBe(TABLE.xml);
    });

    it('xml → yaml, yaml → xml', () => {
      const yaml = convert('xml', 'yaml', TABLE.xml);

      expect(convert('yaml', 'json', yaml)).toBe(TREE.json);
      expect(convert('yaml', 'xml', yaml)).toBe(TABLE.xml);
    });
  });

  describe('csv', () => {
    it('keeps commas, line breaks and quotes inside a field, and spaces around a value', () => {
      expect(convert('csv', 'json', 'a,b\r\n"x,1","l1\nl2"\r\n"q""q", s \r\n')).toBe(
        '[{"a":"x,1","b":"l1\\nl2"},{"a":"q\\"q","b":" s "}]',
      );
      expect(convert('json', 'csv', '[{"a":"x,1","b":"l1\\nl2"},{"a":"q\\"q","b":"\\r"}]')).toBe(
        'a,b\n"x,1","l1\nl2"\n"q""q","\r"\n',
      );
    });

    it('never guesses types', () => {
      expect(convert('csv', 'json', 'a,b,c\n001,true,1e3')).toBe(
        '[{"a":"001","b":"true","c":"1e3"}]',
      );
      expect(convert('csv', 'yaml', 'a,b,c\n001,true,null')).toBe(
        `- a: '001'\n  b: 'true'\n  c: 'null'\n`,
      );
    });

    it('splits records on mixed line breaks', () => {
      expect(convert('csv', 'json', 'a\r\n1\n2\r\n')).toBe('[{"a":"1"},{"a":"2"}]');
    });

    it('a header alone is an empty table', () => {
      expect(convert('csv', 'json', 'a,b')).toBe('[]');
      expect(convert('csv', 'yaml', 'a,b')).toBe('[]\n');
      expect(convert('csv', 'xml', 'a,b')).toBe(xml('<rows/>'));
    });

    it('a table longer than one written batch keeps every row once, in order', () => {
      const values = Array.from({ length: 2001 }, (_, i) => String(i));
      const csv = `n\n${values.join('\n')}\n`;

      for (const target of ['json', 'xml', 'yaml'] as const) {
        expect(convert(target, 'csv', convert('csv', target, csv))).toBe(csv);
      }
    });

    it('one column with an empty value survives both ways', () => {
      expect(convert('csv', 'json', 'a\n\nx\n')).toBe('[{"a":""},{"a":"x"}]');
      const csv = convert('json', 'csv', '[{"a":""},{"a":"x"},{"a":""}]');
      expect(convert('csv', 'json', csv)).toBe('[{"a":""},{"a":"x"},{"a":""}]');
    });

    it('skips blank lines when there are several columns', () => {
      expect(convert('csv', 'json', 'a,b\n\n1,2\n\n')).toBe('[{"a":"1","b":"2"}]');
    });

    it.each([
      ['a repeated column', 'a,b,a\n1,2,3', 'unsupported_structure'],
      ['an empty column name', 'a,,c\n1,2,3', 'unsupported_structure'],
      ['a blank column name', 'a, \n1,2', 'unsupported_structure'],
      ['an extra field', 'a,b\n1,2,3', 'invalid_syntax'],
      ['a missing field', 'a,b\n1', 'invalid_syntax'],
      ['a quoted empty value in place of a record', 'a,b\n""\n1,2', 'invalid_syntax'],
      ['an unclosed quote', 'a\n"x', 'invalid_syntax'],
      ['a quote inside a plain field', 'a\nx"y', 'invalid_syntax'],
    ])('refuses %s', (_case, text, code) => {
      expect(failure('csv', 'json', text)).toBe(code);
    });
  });

  describe('json/yaml → csv', () => {
    it('writes scalars as text and null as an empty string; key order comes from the first row', () => {
      expect(
        convert('json', 'csv', '[{"a":1,"b":true,"c":null},{"c":"x","b":false,"a":-1.5}]'),
      ).toBe('a,b,c\n1,true,\n-1.5,false,x\n');
    });

    it.each([
      ['an empty array', '[]'],
      ['not an array', '{"a":1}'],
      ['a scalar', '"a"'],
      ['an array of scalars', '[1]'],
      ['an array of arrays', '[[1]]'],
      ['null in the array', '[{"a":1},null]'],
      ['a nested object', '[{"a":{"b":1}}]'],
      ['a nested array', '[{"a":[1]}]'],
      ['a missing key', '[{"a":1,"b":2},{"a":1}]'],
      ['another key', '[{"a":1},{"b":1}]'],
      ['an extra key', '[{"a":1},{"a":1,"b":2}]'],
      ['no keys at all', '[{}]'],
      ['an empty key', '[{"":1}]'],
      ['a broken surrogate', '[{"a":"\\ud800"}]'],
    ])('refuses %s', (_case, text) => {
      expect(failure('json', 'csv', text)).toBe('unsupported_structure');
      expect(failure('yaml', 'csv', text)).toBe('unsupported_structure');
    });
  });

  describe('json ↔ yaml', () => {
    it('keeps types', () => {
      const json =
        '{"n":1,"f":1.5,"t":true,"z":null,"s":"1","e":"","o":{},"l":[],"d":"2020-01-01"}';
      expect(convert('yaml', 'json', convert('json', 'yaml', json))).toBe(json);
    });

    it('keeps strings that look like another type', () => {
      const json =
        '["yes","no","~","null","0x1F","1e3","=","<<","- a","# b","a: b"," x ","a\\nb\\n","\\u0000"]';
      expect(convert('yaml', 'json', convert('json', 'yaml', json))).toBe(json);
    });
  });

  describe('json', () => {
    it.each([
      ['a repeated key', '{"a":1,"a":2}'],
      ['a repeated key written with an escape', '{"a":1,"\\u0061":2}'],
      ['a repeated key deep inside', '{"x":[{"b":{"a":1,"a":1}}]}'],
      ['data after the root', '{"a":1} {"b":2}'],
      ['NaN', '[NaN]'],
      ['Infinity', '[Infinity]'],
      ['a comment', '{"a":1} // x'],
      ['a trailing comma', '[1,]'],
      ['a single quote', "{'a':1}"],
      ['whitespace only', ' \n'],
    ])('refuses %s', (_case, text) => {
      expect(failure('json', 'yaml', text)).toBe('invalid_syntax');
    });

    it('accepts the same key in different objects', () => {
      expect(convert('json', 'yaml', '[{"a":1},{"a":{"a":2}}]')).toBe('- a: 1\n- a:\n    a: 2\n');
    });

    it.each(['9007199254740993', '-9007199254740993', '1e400'])(
      'refuses the number %s, which JavaScript cannot hold',
      (number) => {
        expect(failure('json', 'yaml', `[${number}]`)).toBe('unsupported_structure');
      },
    );
  });

  describe('yaml', () => {
    it.each([
      ['an application tag', '!!js/function "x"', 'invalid_syntax'],
      ['a custom tag', '!user {a: 1}', 'invalid_syntax'],
      ['two documents', 'a: 1\n---\nb: 2', 'invalid_syntax'],
      ['a repeated key', 'a: 1\na: 2', 'invalid_syntax'],
      ['an object as a key', '? {a: 1}\n: b', 'invalid_syntax'],
      ['a broken indent', 'a:\n  - 1\n - 2', 'invalid_syntax'],
      ['a comment only', '# x', 'invalid_syntax'],
      ['not a number', 'a: .nan', 'unsupported_structure'],
      ['infinity', 'a: -.inf', 'unsupported_structure'],
      ['a tag named after the depth limit', '!maxDepth x', 'invalid_syntax'],
      ['a cycle', '&a [*a]', 'document_too_complex'],
    ])('refuses %s', (_case, text, code) => {
      expect(failure('yaml', 'json', text)).toBe(code);
    });

    it('refuses an alias bomb instead of expanding it', () => {
      const lines = ['a0: &a0 [x, x, x, x, x, x, x, x, x, x]'];
      for (let i = 1; i < 12; i += 1) {
        const item = `*a${i - 1}`;
        lines.push(`a${i}: &a${i} [${Array(10).fill(item).join(', ')}]`);
      }
      expect(failure('yaml', 'json', lines.join('\n'))).toBe('document_too_complex');
    });

    it('expands an ordinary alias', () => {
      expect(convert('yaml', 'json', 'a: &x {k: 1}\nb: *x')).toBe('{"a":{"k":1},"b":{"k":1}}');
    });
  });

  describe('xml → json', () => {
    it('attributes get @, text #text, repeated elements become an array', () => {
      const text = `<?xml version="1.0" encoding="utf-8"?>
        <!-- comment -->
        <order id="7">
          <item sku="a">one</item>
          <note>plain</note>
          <item>two</item>
          <empty/>
          <flag on="1"/>
        </order>`;
      expect(convert('xml', 'json', text)).toBe(
        '{"order":{"@id":"7","item":[{"@sku":"a","#text":"one"},"two"],"note":"plain","empty":"","flag":{"@on":"1"}}}',
      );
    });

    it('keeps the text of a leaf as it is and drops the spaces between elements', () => {
      expect(convert('xml', 'json', '<a>\n <b> x </b>\n <c>  </c>\n</a>')).toBe(
        '{"a":{"b":" x ","c":"  "}}',
      );
    });

    it('a no-break space is text, not formatting', () => {
      expect(convert('xml', 'json', '<a>&#160;<b/>\u3000</a>')).toBe(
        '{"a":{"#text":"\u00a0\u3000","b":""}}',
      );
    });

    it('joins mixed text, CDATA and standard entities', () => {
      expect(convert('xml', 'json', '<a>x &lt;<b/><![CDATA[<c>&]]>&#1071;</a>')).toBe(
        '{"a":{"#text":"x <<c>&Я","b":""}}',
      );
    });

    it.each([
      ['a DTD', '<!DOCTYPE a><a/>', 'unsupported_structure'],
      [
        'an external entity',
        '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>',
        'unsupported_structure',
      ],
      [
        'an entity bomb',
        '<!DOCTYPE a [<!ENTITY x "y"><!ENTITY z "&x;&x;">]><a>&z;</a>',
        'unsupported_structure',
      ],
      ['an unknown entity', '<a>&nbsp;</a>', 'invalid_syntax'],
      ['two roots', '<a/><b/>', 'invalid_syntax'],
      ['text after the root', '<a/>x', 'invalid_syntax'],
      ['a tag that is not closed', '<a><b></a>', 'invalid_syntax'],
      ['a cut document', '<a>', 'invalid_syntax'],
      ['a repeated attribute', '<a x="1" x="2"/>', 'invalid_syntax'],
      [
        'another declared encoding',
        '<?xml version="1.0" encoding="windows-1251"?><a/>',
        'invalid_encoding',
      ],
    ])('refuses %s', (_case, text, code) => {
      expect(failure('xml', 'json', text)).toBe(code);
    });
  });

  describe('json → xml', () => {
    it('uses the same convention and escapes markup', () => {
      const json =
        '{"a":{"@x":"<\\"&\'>","#text":"1 < 2 & 3","b":[1,"",{"@y":true,"#text":null}],"c":{},"d":null}}';
      const result = convert('json', 'xml', json);

      expect(convert('xml', 'json', result)).toBe(
        '{"a":{"@x":"<\\"&\'>","#text":"1 < 2 & 3","b":["1","",{"@y":"true"}],"c":"","d":""}}',
      );
    });

    it('keeps null in its place in an array', () => {
      expect(convert('json', 'xml', '{"r":{"a":["x",null,"y"]}}')).toBe(
        xml('<r><a>x</a><a/><a>y</a></r>'),
      );
    });

    it('an empty array is an element repeated zero times', () => {
      expect(convert('json', 'xml', '{"r":{"a":[],"b":1}}')).toBe(xml('<r><b>1</b></r>'));
    });

    it('a carriage return survives', () => {
      expect(convert('xml', 'json', convert('json', 'xml', '{"r":"a\\r\\nb"}'))).toBe(
        '{"r":"a\\r\\nb"}',
      );
    });

    it('text that already looks escaped is not unescaped', () => {
      expect(convert('xml', 'json', convert('json', 'xml', '{"r":"&amp;&#13;"}'))).toBe(
        '{"r":"&amp;&#13;"}',
      );
    });

    it.each([
      ['an array at the root', '[1]'],
      ['a scalar at the root', '1'],
      ['null at the root', 'null'],
      ['no root', '{}'],
      ['two roots', '{"a":1,"b":2}'],
      ['a repeated root', '{"a":[1,2]}'],
      ['an attribute as the root', '{"@a":1}'],
      ['text as the root', '{"#text":1}'],
      ['a space in a name', '{"a":{"b c":1}}'],
      ['a digit first', '{"1a":1}'],
      ['an empty name', '{"a":{"":1}}'],
      ['markup in a name', '{"a":{"b><c":1}}'],
      ['a bad attribute name', '{"a":{"@b c":1}}'],
      ['an attribute without a name', '{"a":{"@":1}}'],
      ['an object in an attribute', '{"a":{"@b":{}}}'],
      ['an array in text', '{"a":{"#text":[1]}}'],
      ['an array in an array', '{"a":{"b":[[1]]}}'],
      ['a line break in an attribute', '{"a":{"@b":"x\\ny"}}'],
      ['a control character', '{"a":"\\u0001"}'],
      ['a broken surrogate', '{"a":"\\ud800"}'],
    ])('refuses %s', (_case, text) => {
      expect(failure('json', 'xml', text)).toBe('unsupported_structure');
    });

    it('csv → xml refuses a line break in a column name', () => {
      expect(failure('csv', 'xml', '"a\nb"\n1')).toBe('unsupported_structure');
    });
  });

  describe('xml → csv', () => {
    it('one row with one field is a table too; spaces between elements do not matter', () => {
      expect(
        convert('xml', 'csv', '<rows>\n <row>\n  <field name="a"> 1 </field>\n </row>\n</rows>'),
      ).toBe('a\n 1 \n');
    });

    it('takes the column order from the first row', () => {
      const row = (...names: string[]) =>
        `<row>${names.map((n) => `<field name="${n}">${n}</field>`).join('')}</row>`;
      expect(convert('xml', 'csv', `<rows>${row('b', 'a')}${row('a', 'b')}</rows>`)).toBe(
        'b,a\nb,a\nb,a\n',
      );
    });

    it('a column with a numeric name keeps its place', () => {
      expect(convert('xml', 'csv', convert('csv', 'xml', 'b,1\nx,y\n'))).toBe('b,1\nx,y\n');
    });

    it.each([
      ['another root', '<table><row><field name="a">1</field></row></table>'],
      ['no rows', '<rows/>'],
      ['an empty row', '<rows><row/></rows>'],
      ['another element in rows', '<rows><row><field name="a">1</field></row><x/></rows>'],
      ['text in rows', '<rows>x<row><field name="a">1</field></row></rows>'],
      ['an attribute on a row', '<rows><row id="1"><field name="a">1</field></row></rows>'],
      ['another element in a row', '<rows><row><field name="a">1</field><b/></row></rows>'],
      ['a field without a name', '<rows><row><field>1</field></row></rows>'],
      ['an empty name', '<rows><row><field name="">1</field></row></rows>'],
      ['another attribute', '<rows><row><field name="a" type="x">1</field></row></rows>'],
      ['a nested element', '<rows><row><field name="a"><b/></field></row></rows>'],
      [
        'a repeated name',
        '<rows><row><field name="a">1</field><field name="a">2</field></row></rows>',
      ],
      [
        'different columns',
        '<rows><row><field name="a">1</field></row><row><field name="b">1</field></row></rows>',
      ],
    ])('refuses %s', (_case, text) => {
      expect(failure('xml', 'csv', text)).toBe('unsupported_structure');
    });
  });

  describe('a name from Object.prototype is ordinary data', () => {
    afterEach(() => {
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });

    it.each([
      ['csv', 'json', '__proto__,constructor\n1,2', '[{"__proto__":"1","constructor":"2"}]'],
      ['csv', 'yaml', '__proto__\n1', `- __proto__: '1'\n`],
      ['json', 'csv', '[{"__proto__":1,"toString":2}]', '__proto__,toString\n1,2\n'],
      ['json', 'yaml', '{"__proto__":{"polluted":1}}', '__proto__:\n  polluted: 1\n'],
      ['yaml', 'json', '__proto__: {polluted: 1}', '{"__proto__":{"polluted":1}}'],
      [
        'xml',
        'json',
        '<a><__proto__ polluted="1"/><constructor>x</constructor></a>',
        '{"a":{"__proto__":{"@polluted":"1"},"constructor":"x"}}',
      ],
      [
        'json',
        'xml',
        '{"a":{"__proto__":{"polluted":1},"hasOwnProperty":2}}',
        xml(
          '<a><__proto__><polluted>1</polluted></__proto__><hasOwnProperty>2</hasOwnProperty></a>',
        ),
      ],
    ] as const)('%s → %s', (source, target, text, expected) => {
      expect(convert(source, target, text)).toBe(expected);
    });
  });

  describe('depth', () => {
    const arrays = (depth: number) => '['.repeat(depth) + ']'.repeat(depth);
    const elements = (depth: number) => '<a>'.repeat(depth) + 'x' + '</a>'.repeat(depth);

    it('100 levels pass in every format', () => {
      expect(convert('yaml', 'json', arrays(100))).toBe(arrays(100));
      expect(convert('yaml', 'json', convert('json', 'yaml', arrays(100)))).toBe(arrays(100));
      expect(convert('json', 'xml', convert('xml', 'json', elements(100)))).toBe(
        xml(elements(100)),
      );
    });

    it.each([
      ['json', 'yaml', arrays],
      ['yaml', 'json', arrays],
      ['xml', 'json', elements],
    ] as const)('%s → %s: 101 levels and 50 000 levels are too complex', (source, target, deep) => {
      expect(failure(source, target, deep(101))).toBe('document_too_complex');
      expect(failure(source, target, deep(50_000))).toBe('document_too_complex');
    });
  });

  describe('one very long string', () => {
    const WORDS = 'слово "x" \\ it\'s: #1 \u2028\u0085\t'.repeat(200_000);
    const wrap = (value: unknown) => JSON.stringify([{ a: value, b: 'b' }]);

    it('5 million characters pass through YAML, CSV and XML unchanged', () => {
      const json = wrap(WORDS);

      expect(convert('yaml', 'json', convert('json', 'yaml', json))).toBe(json);
      const csv = convert('json', 'csv', json);
      expect(convert('csv', 'json', csv)).toBe(json);
      expect(convert('yaml', 'json', convert('csv', 'yaml', csv))).toBe(json);
      expect(convert('xml', 'csv', convert('csv', 'xml', csv))).toBe(csv);
    });

    it('also as the whole document', () => {
      const json = JSON.stringify(WORDS);

      expect(convert('yaml', 'json', convert('json', 'yaml', json))).toBe(json);
    });

    it('a key too long for the library is refused, not an internal error', () => {
      const json = JSON.stringify({ ['word '.repeat(1_000_000)]: 1 });

      expect(failure('json', 'yaml', json)).toBe('document_too_complex');
    });
  });

  describe('result limit', () => {
    it('a table over the limit is refused while it is being written', () => {
      const csv = `a\n${'x\n'.repeat(5000)}`;

      expect(failure('csv', 'xml', csv, 10_000)).toBe('result_too_large');
      expect(failure('csv', 'yaml', csv, 10_000)).toBe('result_too_large');
    });

    it('exactly the limit passes, one byte more does not; bytes, not characters', () => {
      const text = '["я"]';
      const size = Buffer.byteLength(convert('json', 'yaml', text));
      expect(size).toBe('- я\n'.length + 1);

      expect(failure('json', 'yaml', text, size)).toBe('no error');
      expect(failure('json', 'yaml', text, size - 1)).toBe('result_too_large');
    });
  });

  describe('an error never quotes the document', () => {
    it.each(TEXT_FORMATS)('%s', (source) => {
      const broken: Record<TextFormat, string> = {
        csv: 'a\n"SECRET',
        json: '{"SECRET',
        xml: '<SECRET><b></SECRET>',
        yaml: 'SECRET: [',
      };
      const target = source === 'json' ? 'yaml' : 'json';
      expect.assertions(2);
      try {
        convert(source, target, broken[source]);
      } catch (error) {
        const { message, stack, cause } = error as Error;
        expect(`${message} ${stack} ${String(cause)}`).not.toContain('SECRET');
        expect(message).toBe('invalid_syntax');
      }
    });
  });
});
