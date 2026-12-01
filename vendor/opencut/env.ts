/**
 * Next.js inlines `process.env`; a few names are still read at run time by the packages
 * (always behind `typeof process` checks), so a quiet stand-in is provided first.
 */
const host = globalThis as { process?: { env: Record<string, string | undefined> } };
host.process ??= { env: { NODE_ENV: 'production' } };
