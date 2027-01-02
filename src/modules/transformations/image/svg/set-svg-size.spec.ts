import { checkSvg } from './check-svg';
import { setSvgSize } from './set-svg-size';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const resize = (text: string, intrinsic: { width: number; height: number } | null) => {
  const checked = checkSvg(Buffer.from(text));
  if (!checked.ok) throw new Error(checked.code);
  return setSvgSize(checked.text, checked.root, { width: 40, height: 20 }, intrinsic).toString();
};

describe('setSvgSize', () => {
  it('replaces the sides and keeps the viewBox and namespaces', () => {
    const text = `<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink" width="10mm" viewBox="0 0 4 2"><g/></svg>`;

    expect(resize(text, { width: 37.8, height: 18.9 })).toBe(
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 4 2" width="40" height="20"><g/></svg>`,
    );
  });

  it('adds a viewBox of the intrinsic size when there is none, so the drawing scales', () => {
    expect(resize(`<svg ${NS} width="4" height="2"/>`, { width: 4, height: 2 })).toBe(
      `<svg ${NS} width="40" height="20" viewBox="0 0 4 2"/>`,
    );
  });

  it('no intrinsic size: no viewBox is made up', () => {
    expect(resize(`<?xml version="1.0"?>\n<svg ${NS}><g/></svg>`, null)).toBe(
      `<?xml version="1.0"?>\n<svg ${NS} width="40" height="20"><g/></svg>`,
    );
  });

  it('escapes the decoded values back', () => {
    expect(resize(`<svg ${NS} data-x="a &amp; &quot;b&quot; &lt;c&gt;&#10;"/>`, null)).toBe(
      `<svg ${NS} data-x="a &amp; &quot;b&quot; &lt;c&gt;&#10;" width="40" height="20"/>`,
    );
  });
});
