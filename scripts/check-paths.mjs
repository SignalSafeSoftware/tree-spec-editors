// CVE-2026-138148: glob exclusions can miss line terminators. Walk generated
// and ignored files directly, without globs or following links outside the tree.
import { readdirSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

function checkName(value) {
    if (/[\r\n\u2028\u2029]/u.test(value)) throw new Error('Line terminator in build path');
}

export function checkBuildPaths(root) {
    const pending = [root];
    while (pending.length) {
        const current = pending.pop();
        for (const entry of readdirSync(current, { withFileTypes: true })) {
            checkName(entry.name);
            if (current === root && entry.name === '.git') continue;
            if (entry.isDirectory()) pending.push(join(current, entry.name));
            if (entry.isSymbolicLink()) checkName(readlinkSync(join(current, entry.name)));
        }
    }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) checkBuildPaths(process.argv[2] ?? join(import.meta.dirname, '..'));
