import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const byName = (left, right) => left.localeCompare(right, 'en');
const identity = pkg => pkg.name + '@' + pkg.version;
const registry = 'https://registry.npmjs.org';

export function channel(version) {
    const match = /^\d+\.\d+\.\d+(?:-(alpha|beta|next|rc)\.\d+)?$/.exec(version);
    assert(match, 'Invalid release version');
    assert.doesNotMatch(version, /(?:^|\.)0\d/, 'Leading zero in release version');
    return match[1] === 'rc' ? 'next' : match[1] ?? 'latest';
}

function selected(receipt, request) {
    const matches = receipt.packages.filter(pkg => identity(pkg) === request);
    assert.equal(matches.length, 1, 'Expected one exact package and version');
    return matches[0];
}

export function approve(env, main, pr, receipt) {
    assert.equal(env.GITHUB_ACTOR_ID, '13615806', 'Only the release owner may approve');
    assert.equal(env.GITHUB_TRIGGERING_ACTOR, env.GITHUB_ACTOR);
    assert.equal(env.GITHUB_RUN_ATTEMPT, '1', 'Approval requires a new dispatch');
    assert.equal(env.GITHUB_REF, 'refs/heads/main');
    assert.equal(main, env.GITHUB_SHA);
    assert.equal(pr.merged, true);
    assert.equal(pr.merge_commit_sha, main);
    assert.equal(pr.base.ref, 'main');
    assert.equal(pr.head.repo.full_name, env.GITHUB_REPOSITORY);
    assert.equal(pr.base.repo.full_name, env.GITHUB_REPOSITORY);
    assert.equal(receipt.publish, false);
    assert.equal(receipt.revision, main);
    assert.equal(receipt.runId, env.GITHUB_RUN_ID);
    assert.equal(receipt.runAttempt, env.GITHUB_RUN_ATTEMPT);
    const pkg = selected(receipt, env.RELEASE_CANDIDATE);
    assert.equal(pkg.status, 'unpublished', 'Expected an unused package version');
    const tag = channel(pkg.version);
    const stable = tag === 'latest';
    const labels = pr.labels.map(label => label.name).filter(name => /^release:/i.test(name));
    assert.deepEqual(labels, ['release:' + (stable ? 'stable' : tag)], 'Expected exactly one matching release label');
    assert.equal(env.RELEASE_APPROVAL, stable ? 'production' : 'prerelease');
    return tag;
}

function verifiedArchive(directory, pkg) {
    assert.match(pkg.name, /^@signalsafe\/[a-z0-9-]+$/);
    const file = pkg.name.slice(1).replace('/', '-') + '-' + pkg.version + '.tgz';
    const paths = readdirSync(directory, {recursive: true}).filter(path => basename(path) === file);
    assert.equal(paths.length, 1, 'Expected one tested archive');
    const archive = resolve(directory, paths[0]);
    const hash = createHash('sha256').update(readFileSync(archive)).digest('hex');
    assert.equal(hash, pkg.sha256 ?? pkg.files[file].sha256, 'Archive digest changed');
    return archive;
}

function extract(archive, destination) {
    const entries = flag => execFileSync('/usr/bin/tar', [flag, archive], {encoding: 'utf8'}).trimEnd().split('\n');
    const files = entries('-tzf');
    assert(entries('-tvzf').every(line => line.startsWith('-')), 'Only regular package files are allowed');
    assert.equal(new Set(files).size, files.length);
    for (const file of files) {
        assert(file.startsWith('package/'));
        assert.doesNotMatch(file, /(^|\/)(?:\.\.?|\.yarnrc\.yml|\.npmrc|\.yarn)(?:\/|$)/);
    }
    execFileSync('/usr/bin/tar', ['-xzf', archive, '-C', destination, '--strip-components=1']);
    return files.map(file => file.slice(8)).toSorted(byName);
}

function workspace(root, pkg) {
    mkdirSync(root);
    const project = read('package.json');
    for (const file of ['package.json', 'yarn.lock', '.yarnrc.yml']) copyFileSync(file, join(root, file));
    const paths = project.workspaces.filter(path => {
        assert.match(path, /^packages\/[a-zA-Z0-9/-]+$/);
        const manifest = join(path, 'package.json');
        mkdirSync(join(root, path), {recursive: true});
        copyFileSync(manifest, join(root, manifest));
        return identity(read(manifest)) === identity(pkg);
    });
    assert.equal(paths.length, 1, 'Expected matching workspace');
    return join(root, paths[0]);
}

// Only omit Yarn's per-file progress records. Keep diagnostics, even if they include a file.
export function diagnostics(lines) {
    return lines.filter(line => !['file', 'location', 'base', 'output'].includes(Object.keys(JSON.parse(line)).join(',')));
}

function checkYarn(cwd, pkg, files, tag, work) {
    const env = {...process.env, YARN_NPM_PUBLISH_REGISTRY: registry, COREPACK_ENABLE_NETWORK: '0',
        YARN_ENABLE_NETWORK: '0', YARN_ENABLE_SCRIPTS: '0'};
    // Use the pinned Yarn shim beside the active Node binary, without a PATH lookup.
    const cli = join(dirname(process.execPath), 'yarn');
    const yarn = args => execFileSync(process.execPath, [cli, ...args], {
        cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
    }).trim();
    const manager = 'yarn@' + yarn(['--version']);
    assert.match(manager, /^yarn@4\./);
    assert.equal(manager, read('package.json').packageManager);
    const lines = yarn(['npm', 'publish', '--dry-run', '--tag', tag, '--json']).split('\n');
    const result = JSON.parse(lines.pop());
    assert.equal(identity(result), identity(pkg));
    assert.equal(result.tag, tag);
    assert.equal(result.registry, registry);
    assert.equal(result.dryRun, true);
    assert.equal(result.staged, false);
    assert.equal(result.published, false);
    assert.deepEqual(result.files.toSorted(byName), files);
    const output = join(work, 'repacked.tgz');
    const compare = join(work, 'compare');
    mkdirSync(compare);
    const pack = yarn(['pack', '--out', output, '--json']);
    process.stderr.write(diagnostics([...lines, ...pack.split('\n')]).join('\n'));
    assert.deepEqual(extract(output, compare), files);
    for (const file of files) {
        const load = file === 'package.json' ? read : readFileSync;
        assert.deepEqual(load(join(compare, file)), load(join(cwd, file)), 'Repacked file changed: ' + file);
    }
}

function preview(directory, pkg, tag, stage) {
    assert.equal(channel(pkg.version), tag);
    const archive = verifiedArchive(directory, pkg);
    const work = mkdtempSync(join(tmpdir(), 'yarn-preview-'));
    try {
        const cwd = workspace(join(work, 'source'), pkg);
        const files = extract(archive, cwd);
        const packed = read(join(cwd, 'package.json'));
        assert.equal(identity(packed), identity(pkg));
        for (const hook of ['prepack', 'postpack', 'prepublish', 'publish', 'postpublish']) {
            assert.equal(packed.scripts[hook], undefined, 'Unexpected publishing hook');
        }
        checkYarn(cwd, pkg, files, tag, work);
        if (stage) {
            mkdirSync(stage);
            copyFileSync(archive, join(stage, basename(archive)));
        }
        console.log('Verified ' + identity(pkg) + ' (' + tag + '). Publishing paused.');
    } finally {
        rmSync(work, {recursive: true, force: true});
    }
}

export function prepare(directory, receipt, env) {
    const request = env.RELEASE_CANDIDATE;
    if (request || env.RELEASE_APPROVAL !== 'none') {
        assert.equal(env.GITHUB_REF, 'refs/heads/main');
        assert.match(env.RELEASE_APPROVAL, /^(prerelease|production)$/);
        assert.match(selected(receipt, request).name, /^@signalsafe\//);
    }
    const packages = receipt.packages.filter(pkg => pkg.name.startsWith('@signalsafe/'));
    assert(packages.length > 0);
    for (const pkg of packages) {
        const stage = identity(pkg) === request ? join(env.RUNNER_TEMP, 'yarn-candidate') : null;
        preview(directory, pkg, channel(pkg.version), stage);
    }
}

export function replay(directory, receipt, env) {
    preview(directory, selected(receipt, env.RELEASE_CANDIDATE), env.DIST_TAG, null);
}
