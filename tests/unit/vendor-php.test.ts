import { describe, expect, it } from 'vitest';
import { REQUIRED, UNIX_EXTENSIONS, WINDOWS_EXTENSIONS } from '../../scripts/vendor-php.mjs';

describe("Benchtop's own PHP for Adminer", () => {
  it('builds in every extension a database driver needs, and IMAP', () => {
    for (const name of REQUIRED) expect(UNIX_EXTENSIONS, name).toContain(name);
    // On Windows, openssl and mbstring may be files of their own or built into php8.dll.
    for (const name of REQUIRED.filter((n: string) => !['openssl', 'mbstring'].includes(n))) expect(WINDOWS_EXTENSIONS, name).toContain(name);
    expect(WINDOWS_EXTENSIONS).toEqual(expect.arrayContaining(['sqlsrv', 'pdo_sqlsrv']));
  });
});
