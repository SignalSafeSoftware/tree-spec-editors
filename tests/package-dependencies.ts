import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

interface RuntimeManifest {
    name: string;
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
}

function runtimeNames(pkg: RuntimeManifest) {
    return new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.peerDependencies ?? {})]);
}

export function assertNoBootstrap(pkg: RuntimeManifest) {
    const runtime = runtimeNames(pkg);
    for (const name of ['react-bootstrap', 'bootstrap']) {
        assert.ok(!runtime.has(name), `${pkg.name} must remain independent of ${name}`);
    }
}

// The isolated React cohorts supply Vite from the package under test.
type Parser = Pick<typeof import('vite'), 'parseSync' | 'Visitor'>;

function imports(path: string, { parseSync, Visitor }: Parser) {
    const { program, errors } = parseSync(path, readFileSync(path, 'utf8'));
    assert.deepEqual(errors, [], path);
    const specifiers = new Set<string>();
    new Visitor({
        ImportDeclaration: node => specifiers.add(node.source.value),
        ExportAllDeclaration: node => specifiers.add(node.source.value),
        ExportNamedDeclaration(node) {
            if (node.source) specifiers.add(node.source.value);
        },
        TSImportType: node => specifiers.add(node.source.value),
        ImportExpression(node) {
            assert.ok(node.source.type === 'Literal' && typeof node.source.value === 'string',
                `Expected a static import target in ${path}`);
            specifiers.add(node.source.value);
        },
    }).visit(program);
    return specifiers;
}

export function assertPackageImports(pkg: RuntimeManifest, root: URL, parser: Parser) {
    const runtime = runtimeNames(pkg);
    runtime.add(pkg.name);
    for (const folder of ['src', 'dist']) {
        const base = fileURLToPath(new URL(folder, root));
        const files = readdirSync(base, { recursive: true, encoding: 'utf8' }).filter(file => /\.[cm]?[jt]sx?$/.test(file));
        assert.ok(files.length, `No files found in ${base}`);
        for (const file of files) {
            const path = join(base, file);
            for (const specifier of imports(path, parser)) {
                const message = `${path} imports ${specifier} outside its package contract`;
                if (specifier.startsWith('.')) {
                    const target = relative(base, resolve(dirname(path), specifier));
                    assert.ok(target !== '..' && !target.startsWith('..' + sep) && !isAbsolute(target), message);
                } else if (!specifier.startsWith('node:')) {
                    const count = specifier.startsWith('@') ? 2 : 1;
                    const name = specifier.split('/').slice(0, count).join('/');
                    assert.ok(runtime.has(name), message);
                    if (name.startsWith('@signalsafe/tree-spec-editor')) assert.equal(specifier, name, message);
                }
            }
        }
    }
}
