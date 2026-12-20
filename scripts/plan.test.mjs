import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';

const script = resolve('scripts/plan.mjs');
function plan(cwd, ...args) {
    return JSON.parse(execFileSync(process.execPath, [script, ...args], { cwd, stdio: 'pipe' }));
}

function fixture(t, moveSource = 'packages/base/move me') {
    const cwd = mkdtempSync(join(tmpdir(), 'package-plan-'));
    t.after(() => rmSync(cwd, { force: true, recursive: true }));
    const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
    git('init', '--quiet');
    const write = (path, json) => {
        mkdirSync(dirname(join(cwd, path)), { recursive: true });
        writeFileSync(join(cwd, path), JSON.stringify(json));
    };
    const pkg = (dir, attrs) =>
        write(`packages/${dir}/package.json`, {
            name: '@signalsafe/' + dir,
            version: '1.0.0',
            ...attrs,
        });
    function register(slugs) {
        write('package.json', { workspaces: slugs.map((slug) => 'packages/' + slug) });
        write('upstreams.json', Object.fromEntries(slugs.map((slug) => [slug, 'fixture'])));
    }
    register(['app', 'view', 'base', 'theme']);
    pkg('app', { peerDependencies: { '@signalsafe/view': '^1.0.0' } });
    pkg('view', { optionalDependencies: { '@signalsafe/base': '1.0.0' } });
    pkg('base', { devDependencies: { '@signalsafe/app': '0.9.0' } });
    pkg('theme');
    write('packages/app/example/package.json', { dependencies: { '@signalsafe/theme': '*' } });
    write('packages/README.md', 'shared');
    write(moveSource, 'move me');
    git('add', '.');
    const base = git('write-tree');
    return { cwd, pkg, write, git, register, changed: () => plan(cwd, 'changed', base) };
}

test('real package inventory has deterministic independent tags and ordered prerequisites', () => {
    const all = plan('.', 'changed');
    assert.deepEqual(plan('.', 'changed', '0'.repeat(40)), all);
    const { packages, publish } = plan('.', 'release');
    assert.equal(publish, false);
    const versions = new Map();
    for (const pkg of packages) {
        assert.equal(pkg.tag, pkg.name.slice('@signalsafe/'.length) + '/v' + pkg.version);
        for (const requirement of pkg.requires) {
            assert.equal(versions.get(requirement.name), requirement.version);
        }
        versions.set(pkg.name, pkg.version);
    }
    assert.deepEqual(
        [...versions.keys()].sort(),
        all.map((slug) => '@signalsafe/' + slug),
    );
});

test('a showcase dependency schedules its owner and transitive test-only consumers', (t) => {
    const { changed, write } = fixture(t);
    assert.deepEqual(changed(), []);
    write('packages/theme/new file', 1);
    assert.deepEqual(changed(), ['app', 'base', 'theme', 'view']);
});

test('deleting the nested manifest retains its owner without reading the removed file', (t) => {
    const { changed, cwd } = fixture(t);
    rmSync(join(cwd, 'packages/app/example/package.json'));
    assert.deepEqual(changed(), ['app', 'base', 'view']);
});

test('staged moves retain both package owners even with newlines in filenames', (t) => {
    const source = 'packages/base/a\nb';
    const { changed, cwd, git } = fixture(t, source);
    renameSync(join(cwd, source), join(cwd, 'packages/theme/b'));
    git('add', '.');
    assert.deepEqual(changed(), ['app', 'base', 'theme', 'view']);
});

test('release planning rejects tracked and untracked line terminators across owners', (t) => {
    for (const separator of ['\n', '\r', '\u2028', '\u2029']) {
        const { cwd, write, git } = fixture(t);
        const file = 'packages/base/sub' + separator + 'directory/input.txt';
        write(file, 'input');
        assert.throws(() => plan(cwd, 'release', 'theme'), /Line terminator in repository path/);
        git('add', '--', file);
        assert.throws(() => plan(cwd, 'release'), /Line terminator in repository path/);
    }
});

test('shared edits and a removed package select all surviving owners', (t) => {
    const { changed, cwd, write, register } = fixture(t);
    register(['app', 'view', 'base']);
    rmSync(join(cwd, 'packages/theme'), { recursive: true });
    assert.deepEqual(changed(), ['app', 'base', 'view']);
    register(['app', 'view', 'base', 'theme']);
    write('packages/theme/package.json', { name: '@signalsafe/theme', version: '1.0.0' });
    write('shared', 1);
    assert.deepEqual(changed(), ['app', 'base', 'theme', 'view']);
});

test('release only selected packages, preserve constraints and flag historical seals', (t) => {
    const { cwd, pkg, write } = fixture(t);
    write('packages/app/release-artifact.json', { name: '@signalsafe/app', version: '0.9.0' });
    const { packages } = plan(cwd, 'release', 'app', 'view');
    assert.deepEqual(
        packages.map((p) => p.name),
        ['@signalsafe/view', '@signalsafe/app'],
    );
    assert.deepEqual(packages[1].requires, [
        { name: '@signalsafe/view', version: '1.0.0', kind: 'peerDependencies', range: '^1.0.0' },
    ]);
    assert.deepEqual(packages[1].seal, { version: '0.9.0', matchesIdentity: false });
    assert.equal(packages[0].seal, null);
    pkg('base', { dependencies: { '@signalsafe/app': '*' } });
    assert.throws(() => plan(cwd, 'release'), /Release dependency cycle/);
});

test('reject unknown packages, missing revisions, invalid arguments and unsafe identifiers', (t) => {
    const { cwd, pkg } = fixture(t);
    assert.throws(() => plan(cwd, 'release', 'unknown'), /Unknown package/);
    assert.throws(() => plan(cwd, 'changed', 'f'.repeat(40)), /fatal:/);
    assert.throws(() => plan(cwd, 'changed', '--help'), /Expected a full base commit SHA/);
    assert.throws(() => plan(cwd, 'bad'), /Usage:/);
    pkg('base', { dependencies: { '@signalsafe/view': false } });
    assert.throws(() => plan(cwd, 'release'), /Invalid constraint/);
    pkg('base', { name: '@signalsafe/bad slug' });
    assert.throws(() => plan(cwd, 'changed'), /AssertionError/);
});

test('nested roots keep their stable owners, consumer edges and tags', (t) => {
    const { cwd, git, write, changed } = fixture(t);
    const paths = { app: 'packages/app/react', view: 'packages/view', base: 'packages/base', theme: 'packages/theme/bootstrap' };
    for (const slug of ['app', 'theme']) {
        renameSync(join(cwd, 'packages', slug), join(cwd, slug));
        mkdirSync(join(cwd, 'packages', slug));
        renameSync(join(cwd, slug), join(cwd, paths[slug]));
    }
    write('package.json', { workspaces: Object.values(paths) });
    assert.deepEqual(changed(), Object.keys(paths).sort());
    const location = resolve('scripts/workspaces.mjs');
    assert.deepEqual(JSON.parse(execFileSync(process.execPath, [location], { cwd })), paths);
    git('add', '.');
    const base = git('write-tree');
    write('packages/app/react/source.ts', 1);
    assert.deepEqual(plan(cwd, 'changed', base), ['app', 'base', 'view']);
    write('packages/theme/bootstrap/styles.css', 1);
    assert.deepEqual(plan(cwd, 'changed', base), Object.keys(paths).sort());
    assert.equal(plan(cwd, 'release', 'theme').packages[0].tag, 'theme/v1.0.0');
});

test('reject unsafe, overlapping, duplicate and unregistered workspaces', (t) => {
    const { cwd, write, pkg } = fixture(t);
    write('package.json', { workspaces: ['packages/../outside'] });
    assert.throws(() => plan(cwd, 'changed'), /AssertionError/);
    write('package.json', { workspaces: ['packages/app', 'packages/app'] });
    assert.throws(() => plan(cwd, 'changed'), /Duplicate workspace/);
    write('package.json', { workspaces: ['packages/app'] });
    assert.throws(() => plan(cwd, 'changed'), /AssertionError/);
    pkg('app/child', { name: '@signalsafe/child' });
    write('upstreams.json', { app: 'fixture', child: 'fixture' });
    write('package.json', { workspaces: ['packages/app', 'packages/app/child'] });
    assert.throws(() => plan(cwd, 'changed'), /Overlapping workspace/);
});
