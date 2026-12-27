import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { approve, assertRehearsalReceipt, channel } from './release.mjs';

const workspaces = {
    'tree-spec-editor-react': 'packages/canvas/react',
    'tree-spec-editor-core': 'packages/core',
    'tree-spec-editor': 'packages/editor/react',
    'tree-spec-editor-theme-bootstrap': 'packages/theme/bootstrap',
};
const slots = [...Object.keys(workspaces), 'receipt', 'scan'];
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const limit = 16 * 1024 * 1024;

function exactNames(names, expected) {
    assert.deepEqual(names.sort(), expected.sort(), 'Unexpected evidence files');
}

export function regularFile(path) {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        const info = fstatSync(fd);
        assert(info.isFile() && info.size > 0 && info.size <= limit, 'Invalid evidence file');
        return readFileSync(fd);
    } finally {
        closeSync(fd);
    }
}

export function checkDirectory(directory, expected) {
    assert(lstatSync(directory).isDirectory(), 'Expected an evidence directory');
    exactNames(readdirSync(directory), expected);
}

function contextFor(directory, pin, dispatch) {
    const expected = dispatch ? [...slots, 'candidate'] : slots;
    checkDirectory(directory, ['context.json', ...expected.map(slot => slot + '.zip')]);
    const raw = regularFile(join(directory, 'context.json'));
    assert(sha256(raw) === pin, 'Untrusted collection');
    const context = JSON.parse(raw);
    assert(raw.equals(Buffer.from(JSON.stringify(context))), 'Noncanonical context');
    const { revision, tree, runId, runAttempt, conclusion, artifacts } = context;
    assert.match(revision, /^[a-f0-9]{40}$/);
    assert.match(tree, /^[a-f0-9]{40}$/);
    assert(['success', 'failure'].includes(conclusion));
    exactNames(Object.keys(artifacts), [...expected]);
    const ids = expected.map(slot => artifacts[slot].id);
    assert.equal(new Set(ids).size, expected.length);
    for (const id of [runId, runAttempt, ...ids]) assert(typeof id === 'string' && /^[1-9]\d*$/.test(id));
    assert.deepEqual(context, {
        repository: 'SignalSafeSoftware/tree-spec-editors', repositoryID: '1513343446', ownerID: '274973613',
        revision, tree, runId, runAttempt, conclusion, artifacts,
        workflow: '.github/workflows/ci.yml', workflowID: '469915063', event: dispatch ? 'workflow_dispatch' : 'push', ref: 'refs/heads/main',
        ...(dispatch ? { approval: context.approval } : {}),
    });
    return context;
}

// Read selected members only, from a private copy of the authenticated bytes. Never unpack into a checkout.
function members(directory, context, slot, names) {
    const bytes = regularFile(join(directory, slot + '.zip'));
    const artifact = context.artifacts[slot];
    assert.deepEqual(artifact, { id: artifact.id, digest: 'sha256:' + sha256(bytes) }, 'Changed GitHub artifact');
    const cwd = mkdtempSync(join(tmpdir(), 'tree-spec-editors-zip-'));
    try {
        writeFileSync(join(cwd, 'input.zip'), bytes, { flag: 'wx', mode: 0o600 });
        const unzip = (mode, ...args) => execFileSync('/usr/bin/unzip', [mode, 'input.zip', ...args],
            { cwd, env: { LC_ALL: 'C' }, stdio: 'pipe', maxBuffer: limit, timeout: 10000 });
        // Info-ZIP's long listing includes Unix file type and uncompressed length.
        const entries = unzip('-Zl').toString().trimEnd().split('\n').slice(2, -1);
        assert.equal(entries.length, names.length);
        for (const line of entries) {
            const [mode, version, host, size] = line.split(/\s+/, 4);
            assert.match(mode, /^-[rwx-]{9}$/, 'Expected regular ZIP member');
            assert.match(version, /^\d+\.\d+$/);
            assert.equal(host, 'unx');
            assert.match(size, /^\d+$/);
            assert(Number(size) <= limit, 'Oversized ZIP member');
        }
        exactNames(unzip('-Z1').toString().trimEnd().split('\n'), [...names]);
        return Object.fromEntries(names.map(name => [name, unzip('-p', name)]));
    } finally {
        rmSync(cwd, { recursive: true });
    }
}

function git(...args) {
    return execFileSync('/usr/bin/git', ['--no-lazy-fetch', '--no-replace-objects', ...args], {
        env: {
            TMPDIR: tmpdir(), GIT_ALLOW_PROTOCOL: '',
            GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
        },
        stdio: 'pipe', maxBuffer: limit, timeout: 10000,
    });
}

function buildInputs({ revision, tree, workflow }, dispatch) {
    assert.equal(git('rev-parse', '--verify', revision + '^{tree}').toString().trim(), tree);
    const paths = [workflow, '.github/actions/setup-packages/action.yml', 'sonar-coverage.json',
        'yarn.lock', 'package.json', ...Object.values(workspaces).map(path => path + '/package.json')];
    if (dispatch) paths.push('scripts/audit-dependencies.mjs',
        '.yarn/patches/picomatch-npm-4.0.7-2906b103fe.patch',
        'packages/editor/react/showcase/package-lock.json',
        'scripts/check-paths.mjs', 'scripts/release.mjs', 'scripts/release-policy.mjs', 'docs/release-baseline.json');
    const inputs = Object.fromEntries(paths.map(path => [path, git('cat-file', 'blob', revision + ':' + path)]));
    const root = JSON.parse(inputs['package.json']);
    exactNames(root.workspaces, Object.values(workspaces));
    return {
        hashes: Object.fromEntries(paths.map(path => [path, sha256(inputs[path])])),
        yarn: root.packageManager,
        inputs,
    };
}

function producer(directory, context, slot, filename, reports) {
    const paths = [filename, 'revision.txt', 'run.txt', ...reports];
    const contents = members(directory, context, slot, [...paths, 'SHA256SUMS']);
    assert(contents['revision.txt'].equals(Buffer.from(context.revision + '\n')), 'Wrong producer revision');
    // Candidate ZIP names include the commit only. Reject any producer reused from a different attempt.
    assert(contents['run.txt'].equals(Buffer.from(context.runId + '/' + context.runAttempt + '\n')), 'Wrong producer run');
    const sums = paths.map(path => sha256(contents[path]) + '  ' + (path === filename ? './' : '') + path);
    exactNames(contents.SHA256SUMS.toString().split('\n'), [...sums, '']);
    return contents[filename];
}

function subject(directory, context, pkg, inputs) {
    const { name, version, status, tag } = pkg;
    const slot = name.slice('@signalsafe/'.length);
    assert(Object.hasOwn(workspaces, slot));
    assert.equal(name, '@signalsafe/' + slot);
    assert(['occupied', 'unpublished'].includes(status));
    assert.equal(tag, slot + '/v' + version);
    const prefix = workspaces[slot] + '/';
    const source = JSON.parse(inputs[prefix + 'package.json']);
    assert.equal(name, source.name);
    assert.equal(version, source.version);
    const target = channel(version);
    const filename = 'signalsafe-' + slot + '-' + version + '.tgz';
    assert.equal(filename, pkg.filename);
    const reports = JSON.parse(inputs['sonar-coverage.json']).reports
        .filter(path => path.startsWith(prefix)).map(path => 'reports/' + path.slice(prefix.length));
    assert(reports.length > 0);
    for (const report of reports) assert.match(report, /^reports\/(?:[a-z]+\/)?[a-z]+\.(?:lcov|info)$/);
    const bytes = producer(directory, context, slot, filename, reports);
    const digest = { sha256: sha256(bytes) };
    assert(bytes.length && pkg.sha256 === digest.sha256, 'Artifact checksum mismatch');
    const hash = createHash('sha512').update(bytes).digest();
    digest.sha512 = hash.toString('hex');
    assert.equal(pkg.integrity, 'sha512-' + hash.toString('base64'), 'Yarn integrity mismatch');
    const pkgInfo = { slot, name, version, status, registry: 'https://registry.npmjs.org', channel: target,
        files: [{ name: filename, digest, size: bytes.length }] };
    return { pkg: pkgInfo, bytes };
}

function sonarEvidence(bytes, revision, scan) {
    assert.equal(scan.project, 'SignalSafeSoftware_tree-spec-editors-successor');
    assert.deepEqual(scan.scope, { branch: 'main' });
    assert(scan.revision === revision && scan.revisionEvidence.isMain === true && scan.revisionEvidence.commit.sha === revision);
    assert(scan.analysisId && scan.task.analysisId === scan.analysisId && scan.task.status === 'SUCCESS');
    assert(Array.isArray(scan.failures) && typeof scan.qualityGate.status === 'string');
    const findings = scan.dependencyRisks.filter(({ status }) => {
        assert(['OPEN', 'CONFIRMED', 'ACCEPTED', 'SAFE', 'FIXED'].includes(status), 'Unknown dependency status');
        return status !== 'SAFE' && status !== 'FIXED';
    }).length;
    assert.equal(scan.measures.sca_count_any_issue, String(findings), 'Incomplete dependency inventory');
    return { sha256: sha256(bytes), analysis: scan.analysisId, gate: scan.qualityGate.status,
        dependencyFindings: findings, inventoryFailures: scan.failures.length };
}

function report(bytes, dispatch) {
    const value = JSON.parse(bytes);
    if (dispatch) {
        assert(bytes.equals(Buffer.from(JSON.stringify(value))) ||
            bytes.equals(Buffer.from(JSON.stringify(value, null, 2) + '\n')), 'Noncanonical report');
    }
    return value;
}

function reconstruct(directory, pin, dispatch) {
    const context = contextFor(directory, pin, dispatch);
    const { inputs, hashes, yarn } = buildInputs(context, dispatch);
    const raw = members(directory, context, 'receipt', ['rehearsal.json'])['rehearsal.json'];
    const receipt = report(raw, dispatch);
    assertRehearsalReceipt(receipt);
    assert(receipt.revision === context.revision &&
        receipt.runId === context.runId && receipt.runAttempt === context.runAttempt, 'Wrong rehearsal receipt');
    exactNames(receipt.packages.map(pkg => pkg.name), Object.keys(workspaces).map(slot => '@signalsafe/' + slot));
    const producers = receipt.packages.map(pkg => subject(directory, context, pkg, inputs));
    const bytes = members(directory, context, 'scan', ['sonar-verification.json'])['sonar-verification.json'];
    const scan = report(bytes, dispatch);
    const sonar = sonarEvidence(bytes, context.revision, scan);
    return { context, inputs, hashes, yarn, raw, receipt, producers, sonar, scan };
}

export function statement(directory, pin) {
    const { context, hashes, yarn, raw, producers, sonar } = reconstruct(directory, pin, false);
    const packages = producers.map(item => item.pkg);
    return {
        _type: 'https://in-toto.io/Statement/v1',
        subject: packages.flatMap(pkg => pkg.files.map(({ name, digest }) => ({ name, digest }))),
        predicateType: 'https://github.com/SignalSafeSoftware/tree-spec-editors/private-rehearsal/v1',
        predicate: { publish: false, contextSHA256: pin, context, inputs: hashes, yarn,
            receiptSHA256: sha256(raw), sonar, packages },
    };
}

function authorize(context, receipt, policy) {
    const { revision, runId, runAttempt, ref, repository, approval } = context;
    assert.equal(context.conclusion, 'success');
    assert.equal(runAttempt, '1');
    assert.equal(policy.repo, 'tree-spec-editors');
    assert.equal(policy.revision, revision);
    assert.equal(policy.runId, runId);
    assert(Number.isSafeInteger(policy.pull) && policy.pull > 0 && approval.pull.number === policy.pull);
    assert.match(approval.actor, /^[a-zA-Z0-9-]+$/);
    assert.equal(typeof approval.createdAt, 'string');
    assert(Number.isFinite(Date.parse(approval.createdAt)));
    assert(approval.pull.labels.every(label => typeof label.name === 'string'));
    assert.deepEqual(approval.jobs, policy.required, 'Incomplete required checks');
    approve({
        GITHUB_ACTOR: approval.actor, GITHUB_ACTOR_ID: approval.actorId, GITHUB_TRIGGERING_ACTOR: approval.triggeringActor,
        GITHUB_RUN_ID: runId, GITHUB_RUN_ATTEMPT: runAttempt, GITHUB_REF: ref, GITHUB_SHA: revision,
        GITHUB_REPOSITORY: repository, RELEASE_CANDIDATE: policy.candidate, RELEASE_APPROVAL: policy.approval,
    }, revision, approval.pull, receipt);
}

// Dispatches require all family producers plus the exact archive retained by the approval job.
// The shared authority pins the full job profile, checks the scan and live registry, and verifies the transfer.
export function dispatchInput(directory, policy, metadata) {
    const { context, inputs, hashes, yarn, receipt, producers, scan } = reconstruct(directory, policy.contextSHA256, true);
    assert.equal(yarn, 'yarn@4.19.0');
    assert.equal(sha256(JSON.stringify(hashes)), policy.inputsSHA256, 'Changed build inputs');
    authorize(context, receipt, policy);
    const { pkg, bytes } = producers.find(({ pkg }) => pkg.name + '@' + pkg.version === policy.candidate);
    const path = workspaces[pkg.slot] + '/package.json';
    const parent = JSON.parse(git('cat-file', 'blob', context.revision + '^1:' + path));
    assert.equal(parent.name, pkg.name);
    assert.notEqual(parent.version, pkg.version, 'Expected a version change in the merged revision');
    const baseline = JSON.parse(inputs['docs/release-baseline.json']);
    exactNames(Object.keys(baseline), Object.keys(workspaces));
    const previous = baseline[pkg.slot];
    assert.deepEqual(receipt.packages.find(item => item.name === pkg.name).previous, previous);
    assert.match(previous.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/);
    assert.match(previous.sha256, /^[a-f0-9]{64}$/);
    assert.match(previous.gitHead, /^[a-f0-9]{40}$/);
    const [file] = pkg.files;
    const archives = members(directory, context, 'candidate', [file.name]);
    assert(bytes.equals(archives[file.name]), 'Candidate differs from tested bytes');
    const { manifest, filesSHA256 } = metadata(bytes);
    assert.deepEqual(manifest, JSON.parse(inputs[path]), 'Published manifest differs from source');
    assert.deepEqual(manifest.publishConfig, { access: 'public' });
    for (const hook of ['preinstall', 'install', 'postinstall']) assert(!Object.hasOwn(manifest.scripts, hook));
    assert.equal(filesSHA256, policy.filesSHA256, 'Unreviewed package file list');
    const evidence = { context, yarn, inputs: hashes, scan, coverage: JSON.parse(inputs['sonar-coverage.json']),
        receipt, pkg, priorVersion: parent.version, previous };
    return { evidence, archives };
}

// Installed on the trusted host with the independently pinned Platform verifier.
// The caller supplies a captured request, never a replacement package or evidence reader.
export function privateTransfer(directory, { authority, metadata }, services) {
    const read = () => dispatchInput(directory, services.loadPolicy(), metadata);
    const verifier = authority({ ...services, readQualified: () => read().evidence });
    return Object.freeze({
        issue: request => verifier.issue(read().archives, request),
        redeem: (proof, request) => verifier.redeem(proof, read().archives, request),
    });
}
