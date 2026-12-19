import { fileURLToPath } from 'node:url';
import { fixNodeEsmRelativeImports } from '../../../scripts/node-esm.mjs';

fixNodeEsmRelativeImports(fileURLToPath(new URL('../dist', import.meta.url)));
