import { checkSvg } from './check-svg';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const svg = (inner = '', attributes = '') => `<svg ${NS}${attributes}>${inner}</svg>`;
const check = (text: string) => checkSvg(Buffer.from(text, 'utf8'));
const codeOf = (text: string) => {
  const result = check(text);
  return result.ok ? 'ok' : result.code;
};

describe('checkSvg', () => {
  describe('accepts', () => {
    it.each([
      ['a plain SVG', svg('<rect width="10" height="10"/>')],
      [
        'a prolog and a comment before the root',
        `<?xml version="1.0" encoding="UTF-8"?><!-- a -->${svg()}`,
      ],
      ['a local reference', svg('<defs><g id="a"/></defs><use href="#a"/>')],
      [
        'xlink:href to a fragment',
        svg('<use xlink:href="#a"/>', ' xmlns:xlink="http://www.w3.org/1999/xlink"'),
      ],
      ['url() to a fragment', svg('<rect fill="url(#g)" style="fill: url( \'#g\' )"/>')],
      ['elements of another namespace', svg('<x:meta xmlns:x="urn:x"/>')],
      ['a style without links', svg('<style>rect { fill: red; }</style>')],
      [
        'a Windows path in editor metadata',
        svg(
          '',
          ' xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" inkscape:export-filename="C:\\tmp\\a.png"',
        ),
      ],
    ])('%s', (_name, text) => {
      expect(codeOf(text)).toBe('ok');
    });

    it('a byte order mark', () => {
      const result = checkSvg(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(svg())]));
      expect(result.ok).toBe(true);
    });

    it('returns the root attributes and the exact bounds of its start tag', () => {
      const text = `<!-- 😀 --><svg ${NS} width="10"><g/></svg>`;
      const result = check(text);
      if (!result.ok) throw new Error(result.code);
      expect(result.text.slice(result.root.start, result.root.end)).toBe(`<svg ${NS} width="10">`);
      expect(result.root.attributes.get('width')).toBe('10');
    });

    it('bounds of a root with CRLF after its name', () => {
      const text = `<svg\r\n  ${NS}><g/></svg>`;
      const result = check(text);
      if (!result.ok) throw new Error(result.code);
      expect(result.text.slice(result.root.start, result.root.end)).toBe(`<svg\r\n  ${NS}>`);
    });

    it('bounds of a self-closing root', () => {
      const text = `<svg ${NS}/>`;
      const result = check(text);
      if (!result.ok) throw new Error(result.code);
      expect(result.text.slice(result.root.start, result.root.end)).toBe(text);
    });
  });

  describe('unsafe → unsafe_svg', () => {
    it.each([
      ['a DTD', `<!DOCTYPE svg>${svg()}`],
      [
        'a DTD with an entity',
        `<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>${svg('&x;')}`,
      ],
      ['a stylesheet instruction', `<?xml-stylesheet href="x.css"?>${svg()}`],
      ['script', svg('<script>alert(1)</script>')],
      ['foreignObject', svg('<foreignObject><div/></foreignObject>')],
      ['script of another namespace', svg('<x:script xmlns:x="urn:x"/>')],
      ['an event handler', svg('<rect onclick="x()"/>')],
      ['an event handler in capitals', svg('', ' ONLOAD="x()"')],
      ['href with a space', svg('<use href=" #a"/>')],
      ['href to another file', svg('<use href="other.svg#a"/>')],
      [
        'xlink:href to http',
        svg('<image xlink:href="http://x/a.png"/>', ' xmlns:xlink="http://www.w3.org/1999/xlink"'),
      ],
      ['href to data:', svg('<image href="data:image/svg+xml,&lt;svg/&gt;"/>')],
      ['href hidden behind a character reference', svg('<a href="&#x6a;avascript:x()"/>')],
      ['url() to http', svg('<rect fill="url( \'http://x/a\' )"/>')],
      ['url() in a style attribute', svg('<rect style="background:url(x.png)"/>')],
      ['a CSS escape', svg('<rect style="fill:\\75 rl(x)"/>')],
      ['@import in style', svg('<style>@import "x.css";</style>')],
      ['url() in CDATA of style', svg('<style><![CDATA[a{fill:url(http://x)}]]></style>')],
      [
        '@import after a self-closing style',
        svg('<style/><style>@import "http://x/a.css";</style>'),
      ],
      ['@import split by a comment', svg('<style>@imp<!---->ort "x.css";</style>')],
      ['url() split by a comment', svg('<style>a{fill:ur<!---->l(http://x)}</style>')],
      ['@import split by CDATA', svg('<style>@imp<![CDATA[ort "x.css";]]></style>')],
      ['xml:base', svg('<use href="#a" xml:base="http://x/"/>')],
      ['a CSS escape in a presentation attribute', svg('<rect fill="\\75 rl(x)"/>')],
      ['url() in editor metadata', svg('<x:m xmlns:x="urn:x" x:a="url(http://x/a)"/>')],
      [
        'an animation that sets href',
        svg('<image href="#a"><set attributeName="href" to="http://x/a.png"/></image>'),
      ],
      [
        'an animation that sets xlink:href',
        svg(
          '<image href="#a"><animate attributeName="xlink:href" values="http://x/a.png"/></image>',
        ),
      ],
    ])('%s', (_name, text) => {
      expect(codeOf(text)).toBe('unsafe_svg');
    });
  });

  describe('not an SVG → content_mismatch', () => {
    it.each([
      ['root html', '<html xmlns="http://www.w3.org/1999/xhtml"/>'],
      ['svg without a namespace', '<svg/>'],
      ['svg of another namespace', '<svg xmlns="urn:x"/>'],
    ])('%s', (_name, text) => {
      expect(codeOf(text)).toBe('content_mismatch');
    });
  });

  describe('damaged → corrupted_image', () => {
    it.each([
      ['cut XML', `<svg ${NS}><g>`],
      ['an unknown entity', svg('&foo;')],
      ['another declared encoding', `<?xml version="1.0" encoding="ISO-8859-1"?>${svg()}`],
      ['no XML at all', 'not xml'],
    ])('%s', (_name, text) => {
      expect(codeOf(text)).toBe('corrupted_image');
    });

    it('bytes that are not UTF-8', () => {
      const result = checkSvg(Buffer.from([0x3c, 0x73, 0x76, 0x67, 0xff, 0x3e]));
      expect(result).toEqual({ ok: false, code: 'corrupted_image' });
    });
  });
});
