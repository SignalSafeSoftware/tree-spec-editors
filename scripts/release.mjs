import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, lstatSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, posix, resolve } from 'node:path';
// Shared from Platform. The rehearsal verifier pins this file across all five workspaces.
import { archiveSeal, checkManifest, repo, retainEvidence, successor } from './release-policy.mjs';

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

export function assertRehearsalReceipt(receipt) {
    assert.deepEqual(Object.keys(receipt).sort(byName), ['packages', 'publish', 'revision', 'runAttempt', 'runId'],
        'Unexpected rehearsal receipt fields');
    assert.equal(receipt.publish, false);
}

function selected(receipt, request) {
    const matches = receipt.packages.filter(pkg => identity(pkg) === request);
    assert.equal(matches.length, 1, 'Expected one exact package and version');
    return matches[0];
}

// Public successors only. A dispatch selects one dry replay and confers no write access.
export function verifyDispatch(env, event) {
    const source = event.repository;
    assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
    assert.equal(env.GITHUB_WORKFLOW_REF, successor.name + '/.github/workflows/ci.yml@refs/heads/main');
    assert.match(env.GITHUB_SHA, /^[0-9a-f]{40}$/);
    assert.equal(env.GITHUB_WORKFLOW_SHA, env.GITHUB_SHA);
    assert.equal(env.GITHUB_REF, 'refs/heads/main');
    assert.equal(env.GITHUB_REF_PROTECTED, 'true');
    assert.equal(env.GITHUB_RUN_ATTEMPT, '1');
    assert.equal(env.GITHUB_ACTOR_ID, '13615806');
    assert.equal(env.GITHUB_ACTOR, 'denverprogrammer');
    assert.equal(env.GITHUB_TRIGGERING_ACTOR, env.GITHUB_ACTOR);
    assert.equal(env.GITHUB_REPOSITORY, successor.name);
    assert.equal(env.GITHUB_REPOSITORY_ID, String(successor.id));
    assert.equal(env.GITHUB_REPOSITORY_OWNER_ID, '274973613');
    assert.equal(source.id, successor.id);
    assert.equal(source.owner.id, 274973613);
    assert.equal(source.full_name, successor.name);
    assert.equal(source.default_branch, 'main');
    assert.equal(source.visibility, 'public');
    assert.equal(source.private, false);
    assert.equal(source.archived, false);
    assert.equal(source.fork, false);
    assert.equal(event.inputs.release_candidate, env.RELEASE_CANDIDATE);
    assert.equal(event.inputs.release_approval, env.RELEASE_APPROVAL);
    assert.equal(event.inputs.package ?? '', successor.selector, 'Full rehearsal required');
}

function approvalFor(tag) {
    return tag === 'latest' ? 'production' : 'prerelease';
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
    assertRehearsalReceipt(receipt);
    assert.equal(receipt.revision, main);
    assert.equal(receipt.runId, env.GITHUB_RUN_ID);
    assert.equal(receipt.runAttempt, env.GITHUB_RUN_ATTEMPT);
    const pkg = selected(receipt, env.RELEASE_CANDIDATE);
    assert.equal(pkg.status, 'unpublished', 'Expected an unused package version');
    const tag = channel(pkg.version);
    const stable = tag === 'latest';
    const labels = pr.labels.map(label => label.name).filter(name => /^release:/i.test(name));
    assert.deepEqual(labels, ['release:' + (stable ? 'stable' : tag)], 'Expected exactly one matching release label');
    assert.equal(env.RELEASE_APPROVAL, approvalFor(tag));
    return tag;
}

function integrity(data) {
    return 'sha512-' + createHash('sha512').update(data).digest('base64');
}

function archiveName(pkg) {
    channel(pkg.version);
    assert.match(pkg.name, /^@signalsafe\/[a-z0-9-]+$/);
    return pkg.name.slice(1).replace('/', '-') + '-' + pkg.version + '.tgz';
}

function verifiedArchive(directory, pkg) {
    const file = archiveName(pkg);
    const seal = archiveSeal(pkg, file);
    const paths = readdirSync(directory, {recursive: true}).filter(path => basename(path) === file);
    assert.equal(paths.length, 1, 'Expected one tested archive');
    const archive = resolve(directory, paths[0]);
    assert(lstatSync(archive).isFile(), 'Expected regular archive');
    const data = readFileSync(archive);
    assert.equal(createHash('sha256').update(data).digest('hex'), seal.sha256, 'Archive digest changed');
    assert.equal(integrity(data), seal.integrity, 'Archive integrity changed');
    return data;
}

// Validate actual member names independently of the packers' glob matching.
export function packageFiles(members, rules) {
    const files = members.map(name => {
        assert.match(name, /^package\//, 'Expected package root');
        assert.doesNotMatch(name, /[\p{Cc}\p{Cs}\u2028\u2029\\:]/u, 'Unsafe archive member');
        assert.doesNotMatch(name, /\/(?:[./ ]|$)|[. ](?:\/|$)/, 'Unsafe archive member');
        return name.slice(8);
    });
    const keys = files.map(file => file.normalize('NFC').toLowerCase());
    assert.equal(new Set(keys).size, files.length, 'Duplicate archive member');
    assert(files.includes('package.json'), 'Missing package manifest');
    const directories = new Set(['dist', 'docs', 'gallery-dist']);
    const allowed = ['package.json', ...rules.filter(rule => !rule.startsWith('!'))]
        .map(rule => directories.has(rule) ? rule + '/**' : rule);
    const denied = rules.filter(rule => rule.startsWith('!')).map(rule => rule.slice(1));
    for (const file of files) {
        const matches = rule => posix.matchesGlob(file, rule);
        assert(!denied.some(rule => matches(rule) || file.startsWith(rule + '/')), 'Excluded archive member');
        assert(allowed.some(matches), 'File outside workspace allowlist');
    }
    return files;
}

function extract(archive, destination, rules) {
    // One parser for names and contents. Never split a tar listing on newlines
    // or let an archive supply extraction paths, links or file permissions.
    const scratch = mkdtempSync(join(dirname(archive), 'members-'));
    const members = JSON.parse(execFileSync('/usr/bin/python3', ['-IS', '-c', `
import json, shutil, sys, tarfile
with tarfile.open(sys.argv[1], 'r:gz') as archive:
    for index, member in enumerate(archive):
        if member.type not in (tarfile.REGTYPE, tarfile.AREGTYPE) or member.linkname or member.issparse():
            print("null")
            sys.exit(0)
        with archive.extractfile(member) as source, open(str(index), "xb") as output:
            shutil.copyfileobj(source, output)
    print(json.dumps(archive.getnames()))
`, archive], {cwd: scratch, env: {TMPDIR: scratch}, encoding: 'utf8'}));
    assert(members, 'Only regular package files are allowed');
    const files = packageFiles(members, rules);
    for (const [index, file] of files.entries()) {
        const path = join(destination, file);
        mkdirSync(dirname(path), {recursive: true});
        renameSync(join(scratch, String(index)), path);
    }
    return files.toSorted(byName);
}

function workspace(root, pkg) {
    mkdirSync(root);
    const project = read(join(repo, 'package.json'));
    assert.equal(project.packageManager, 'yarn@4.19.0');
    for (const file of ['package.json', 'yarn.lock']) copyFileSync(join(repo, file), join(root, file));
    writeFileSync(join(root, '.yarnrc.yml'), 'nodeLinker: node-modules\nenableScripts: false\n');
    const paths = project.workspaces.filter(path => {
        assert.match(path, /^packages\/[a-zA-Z0-9/-]+$/);
        const manifest = join(path, 'package.json');
        mkdirSync(join(root, path), {recursive: true});
        copyFileSync(join(repo, manifest), join(root, manifest));
        return identity(read(join(repo, manifest))) === identity(pkg);
    });
    assert.equal(paths.length, 1, 'Expected matching workspace');
    const cwd = join(root, paths[0]);
    assert.deepEqual(read(join(cwd, 'package.json')).repository, {
        type: 'git', url: 'git+https://github.com/' + successor.name + '.git', directory: paths[0],
    }, 'Unexpected npm source repository');
    return cwd;
}

// Only omit Yarn's per-file progress records. Keep diagnostics, even if they include a file.
export function diagnostics(lines) {
    return lines.filter(line => !['file', 'location', 'base', 'output'].includes(Object.keys(JSON.parse(line)).join(',')));
}

function checkYarn(cwd, pkg, files, tag, work) {
    // No tokens, inherited Node hooks, user Yarn configuration or network access.
    const env = {
        HOME: work, PATH: dirname(process.execPath), COREPACK_ENABLE_NETWORK: '0',
        COREPACK_HOME: process.env.COREPACK_HOME ?? join(homedir(), '.cache/node/corepack'),
        YARN_IGNORE_PATH: '1', YARN_ENABLE_NETWORK: '0', YARN_ENABLE_SCRIPTS: '0',
        YARN_ENABLE_TELEMETRY: '0', YARN_NPM_PUBLISH_REGISTRY: registry,
    };
    // Use the pinned Yarn shim beside the active Node binary, without a PATH lookup.
    const cli = join(dirname(process.execPath), 'yarn');
    const yarn = args => execFileSync(process.execPath, [cli, ...args], {
        cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
    }).trim();
    const manager = 'yarn@' + yarn(['--version']);
    assert.equal(manager, 'yarn@4.19.0');
    assert.equal(manager, read(join(repo, 'package.json')).packageManager);
    const lines = yarn(['npm', 'publish', '--dry-run', '--access', 'public', '--tag', tag, '--json']).split('\n');
    const result = JSON.parse(lines.pop());
    assert.equal(identity(result), identity(pkg));
    assert.equal(result.tag, tag);
    assert.equal(result.registry, registry);
    assert.equal(result.access, 'public');
    assert.equal(result.dryRun, true);
    assert.equal(result.staged, false);
    assert.equal(result.published, false);
    assert.deepEqual(result.files.toSorted(byName), files);
    const output = join(work, 'repacked.tgz');
    const compare = join(work, 'compare');
    mkdirSync(compare);
    const pack = yarn(['pack', '--out', output, '--json']);
    process.stderr.write(diagnostics([...lines, ...pack.split('\n')]).join('\n'));
    assert.deepEqual(extract(output, compare, read(join(cwd, 'package.json')).files), files);
    for (const file of files) {
        const load = file === 'package.json' ? read : readFileSync;
        assert.deepEqual(load(join(compare, file)), load(join(cwd, file)), 'Repacked file changed: ' + file);
    }
    return readFileSync(output);
}

function packCandidate(bytes, pkg, tag, seedFiles) {
    assert.equal(channel(pkg.version), tag);
    const work = mkdtempSync(join(tmpdir(), 'yarn-preview-'));
    try {
        const cwd = workspace(join(work, 'source'), pkg);
        const source = read(join(cwd, 'package.json'));
        const archive = join(work, 'input.tgz');
        writeFileSync(archive, bytes, {flag: 'wx'});
        const files = extract(archive, cwd, source.files);
        if (seedFiles) assert.deepEqual(files, seedFiles, 'Unexpected npm seed file list');
        const packed = read(join(cwd, 'package.json'));
        assert.equal(identity(packed), identity(pkg));
        for (const hook of ['prepack', 'postpack', 'prepublish', 'publish', 'postpublish']) {
            assert.equal(packed.scripts[hook], undefined, 'Unexpected publishing hook');
        }
        checkManifest(packed);
        assert.deepEqual(packed, source, 'Package manifest differs from workspace');
        return checkYarn(cwd, pkg, files, tag, work);
    } finally {
        rmSync(work, {recursive: true, force: true});
    }
}

// The npm seed defines the allowed contents. Only the final Yarn bytes go to the
// rehearsal consumer, receipt and independent replay.
export function packForConsumer(directory, packed) {
    assert.equal(packed.filename, archiveName(packed));
    const archive = join(directory, packed.filename);
    assert(lstatSync(archive).isFile());
    const seed = readFileSync(archive);
    assert.equal(integrity(seed), packed.integrity, 'Invalid npm seed');
    const expected = packed.files.map(file => file.path).toSorted(byName);
    const data = packCandidate(seed, packed, channel(packed.version), expected);
    writeFileSync(archive, data);
    return integrity(data);
}

function preview(directory, pkg, tag) {
    const archive = verifiedArchive(directory, pkg);
    const data = packCandidate(archive, pkg, tag);
    assert(data.equals(archive), 'Yarn archive bytes differ from tested archive');
    console.log('Verified ' + identity(pkg) + ' (' + tag + '). Publishing paused.');
    return archive;
}

export function prepare(directory, receipt, env, evidenceDirectory) {
    assertRehearsalReceipt(receipt);
    const request = env.RELEASE_CANDIDATE;
    if (request || env.RELEASE_APPROVAL !== 'none') {
        assert.equal(env.GITHUB_REF, 'refs/heads/main');
        const candidate = selected(receipt, request);
        assert.match(candidate.name, /^@signalsafe\//);
        assert.equal(candidate.status, 'unpublished', 'Expected an unused package version');
        assert.equal(env.RELEASE_APPROVAL, approvalFor(channel(candidate.version)));
    }
    const packages = receipt.packages.filter(pkg => pkg.name.startsWith('@signalsafe/'));
    assert(packages.length > 0);
    // Retain only the original consumer bytes named in the receipt. The release
    // candidate stays separate and always contains just the requested package.
    const archives = packages.map(pkg => ({
        pkg, file: archiveName(pkg), data: preview(directory, pkg, channel(pkg.version)),
    }));
    retainEvidence(evidenceDirectory, archives);
    for (const {pkg, file, data} of archives) {
        if (identity(pkg) === request) {
            const stage = join(env.RUNNER_TEMP, 'yarn-candidate');
            mkdirSync(stage);
            writeFileSync(join(stage, file), data, {flag: 'wx'});
        }
    }
}

export function replay(directory, receipt, env) {
    assertRehearsalReceipt(receipt);
    const pkg = selected(receipt, env.RELEASE_CANDIDATE);
    assert.deepEqual(readdirSync(directory), [archiveName(pkg)], 'Unexpected candidate contents');
    const archive = preview(directory, pkg, env.DIST_TAG);
    return Object.freeze({
        name: pkg.name, version: pkg.version, revision: receipt.revision,
        channel: env.DIST_TAG, archive, integrity: integrity(archive),
        sha256: createHash('sha256').update(archive).digest('hex'),
    });
}
