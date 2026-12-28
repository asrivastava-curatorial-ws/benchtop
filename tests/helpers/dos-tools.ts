import { readFileSync } from 'node:fs';
import { loadToolsWith } from '../../src/lib/dos/tools';

loadToolsWith(async (name) => new Uint8Array(readFileSync(new URL(`../../public/dos/tools/${name}`, import.meta.url))));
