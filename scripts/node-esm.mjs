import fs from 'node:fs';
import path from 'node:path';

export function fixNodeEsmRelativeImports(targetDir, { allowMissing = false } = {}) {
    const directory = fs.lstatSync(targetDir, { throwIfNoEntry: false });
    if (!directory && allowMissing) return;
    if (!directory?.isDirectory()) {
        throw new Error('Expected a real dist directory');
    }

    const explicitExtensionRe = /\.(?:[cm]?js|json|css|svg|png|jpe?g|gif|webp|map)$/i;
    let changedFiles = 0;

    const listFiles = (dir) => {
        const files = [];
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                files.push(...listFiles(fullPath));
            } else if (entry.isFile() && (fullPath.endsWith('.js') || fullPath.endsWith('.d.ts'))) {
                files.push(fullPath);
            }
        }
        return files;
    };

    const resolveRuntimeSpecifier = (filePath, specifier) => {
        if (explicitExtensionRe.test(specifier)) {
            return specifier;
        }
        const baseDir = path.dirname(filePath);
        const fileCandidate = path.join(baseDir, `${specifier}.js`);
        if (fs.existsSync(fileCandidate)) {
            return `${specifier}.js`;
        }
        const indexCandidate = path.join(baseDir, specifier, 'index.js');
        if (fs.existsSync(indexCandidate)) {
            return `${specifier}/index.js`;
        }
        return specifier;
    };

    const rewriteSpecifiers = (filePath, content) => {
        const replacers = [
            /\bfrom\s+(['"])(\.{1,2}\/[^'"]+)\1/g,
            /\bimport\s+(['"])(\.{1,2}\/[^'"]+)\1/g,
        ];
        let updated = content;
        for (const pattern of replacers) {
            updated = updated.replace(pattern, (full, _quote, specifier) => {
                const nextSpecifier = resolveRuntimeSpecifier(filePath, specifier);
                return full.replace(specifier, nextSpecifier);
            });
        }
        return updated;
    };

    for (const filePath of listFiles(targetDir)) {
        const content = fs.readFileSync(filePath, 'utf8');
        const updated = rewriteSpecifiers(filePath, content);
        if (updated !== content) {
            fs.writeFileSync(filePath, updated);
            changedFiles += 1;
        }
    }

    if (changedFiles > 0) {
        console.log(
            `fix-node-esm-relative-imports: updated ${changedFiles} file(s) in ${targetDir}`,
        );
    }
}
