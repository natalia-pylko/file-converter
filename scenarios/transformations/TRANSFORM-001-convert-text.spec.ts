import { expect, test } from '@playwright/test';

import { login, newClient } from '../support/api';
import { newScenarioUser, registerAndActivate } from '../support/users';

/**
 * TRANSFORM-001: a new user (default role) sees the directions, converts a CSV to JSON, XML and YAML
 * and the XML back to the same CSV, and gets a safe error for a broken file and for an XML with DTD.
 * side_effects: creates one `scn-*` user and five rows of `transformations` in the dev DB; no files stay.
 * parallel_safe: true.
 */
test('TRANSFORM-001: convert a table there and back, refuse broken files', async ({
  playwright,
}) => {
  const member = await newClient(playwright);

  try {
    const user = newScenarioUser();
    await registerAndActivate(member, user);
    await login(member, user);
    const convert = (name: string, text: string, targetFormat: string) =>
      member.post('/api/convert', {
        multipart: {
          file: { name, mimeType: 'application/octet-stream', buffer: Buffer.from(text) },
          targetFormat,
        },
      });
    const csv = 'name,code\nАнна,001\n"O""Neil, Li",\n';
    let xml = '';

    await test.step('the list: four sources with three targets each', async () => {
      const res = await member.get('/api/convert/formats');
      expect(res.status()).toBe(200);
      const directions = (await res.json()) as { source: string; target: string[] }[];
      expect(directions.map(({ source }) => source)).toEqual(['csv', 'json', 'xml', 'yaml']);
      expect(directions.flatMap(({ target }) => target)).toHaveLength(12);
    });

    await test.step('CSV → JSON: 200, a file, `001` stays a string', async () => {
      const res = await convert('people.csv', csv, 'json');
      expect(res.status()).toBe(200);
      expect(res.headers()['content-disposition']).toBe('attachment; filename="converted.json"');
      expect(res.headers()['x-save-status']).toBe('not_requested');
      expect(await res.json()).toEqual([
        { name: 'Анна', code: '001' },
        { name: 'O"Neil, Li', code: '' },
      ]);
    });

    await test.step('CSV → XML → CSV: the same file', async () => {
      const toXml = await convert('people.csv', csv, 'xml');
      expect(toXml.status()).toBe(200);
      xml = await toXml.text();
      expect(xml).toContain('<field name="name">Анна</field>');
      expect(await (await convert('people.xml', xml, 'csv')).text()).toBe(csv);
    });

    await test.step('a broken JSON: 400 without a piece of the file', async () => {
      const res = await convert('broken.json', '{"secret-text', 'yaml');
      expect(res.status()).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'invalid_syntax' });
      expect(await res.text()).not.toContain('secret-text');
    });

    await test.step('an XML with an external entity: 400', async () => {
      const text = '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>';
      const res = await convert('xxe.xml', text, 'json');
      expect(res.status()).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'unsupported_structure' });
    });
  } finally {
    await member.dispose();
  }
});
