import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { channel } from '../scripts/release.mjs';
import { paths, read } from '../scripts/workspaces.mjs';

export const sha = data => createHash('sha256').update(data).digest('hex');
const git = (...args) => execFileSync('/usr/bin/git',
    ['-c', 'user.name=fixture', '-c', 'user.email=test@example.invalid', ...args],
    { encoding: 'utf8', env: { TMPDIR: tmpdir(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();
export const revision = git('rev-parse', 'HEAD');
const tree = git('rev-parse', 'HEAD^{tree}');
export function bundle(t, source = { revision, tree }) {
    const { revision, tree } = source;
    const base = mkdtempSync(join(tmpdir(), 'tree-spec-editors-observe-'));
    t.after(() => rmSync(base, { recursive: true, force: true }));
    const directory = join(base, 'bundle');
    mkdirSync(directory);
    const context = {
        repository: 'SignalSafeSoftware/tree-spec-editors', repositoryID: '1513343446', ownerID: '274973613',
        revision, tree, runId: '12', runAttempt: '1', workflow: '.github/workflows/ci.yml', workflowID: '469915063',
        event: 'push', ref: 'refs/heads/main', conclusion: 'failure', artifacts: {},
    };
    const receipt = { revision, runId: '12', runAttempt: '1', publish: false, packages: [] };
    const scan = {
        project: 'SignalSafeSoftware_tree-spec-editors-successor', scope: { branch: 'main' }, revision,
        revisionEvidence: { isMain: true, commit: { sha: revision } },
        task: { analysisId: 'scan', status: 'SUCCESS' }, analysisId: 'scan', qualityGate: { status: 'OK' },
        failures: ['open finding'], measures: { sca_count_any_issue: '1' }, dependencyRisks: [{ status: 'OPEN' }, { status: 'SAFE' }, { status: 'FIXED' }],
    };
    const artifacts = {};
    const reports = read('sonar-coverage.json').reports;
    for (const [slot, path] of Object.entries(paths)) {
        const { name, version } = JSON.parse(git('show', revision + ':' + path + '/package.json'));
        const filename = 'signalsafe-' + slot + '-' + version + '.tgz';
        const bytes = source.archives?.[slot] ?? 'test-' + slot;
        const items = artifacts[slot] = {
            [filename]: bytes, 'revision.txt': revision + '\n', 'run.txt': '12/1\n',
        };
        for (const file of reports.filter(file => file.startsWith(path + '/'))) {
            items['reports' + file.slice(path.length)] = 'coverage';
        }
        items.SHA256SUMS = Object.entries(items).map(([file, data]) =>
            sha(data) + '  ' + (file === filename ? './' : '') + file + '\n').join('');
        const integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64');
        receipt.packages.push({ name, version, status: 'occupied', tag: slot + '/v' + version,
            filename, sha256: sha(bytes), integrity });
    }
    function seal(encode = JSON.stringify) {
        artifacts.receipt = { 'rehearsal.json': encode(receipt) };
        artifacts.scan = { 'sonar-verification.json': JSON.stringify(scan, null, 2) + '\n' };
        let index = 0;
        for (const [slot, items] of Object.entries(artifacts)) {
            const cwd = join(base, slot);
            mkdirSync(cwd);
            for (const [name, bytes] of Object.entries(items)) {
                mkdirSync(dirname(join(cwd, name)), { recursive: true });
                if (bytes === null) symlinkSync('other', join(cwd, name));
                else writeFileSync(join(cwd, name), bytes);
            }
            const file = join(directory, slot + '.zip');
            execFileSync('zip', ['-qy', file, ...Object.keys(items)], { cwd });
            context.artifacts[slot] = { id: String(++index), digest: 'sha256:' + sha(readFileSync(file)) };
        }
        const raw = JSON.stringify(context);
        writeFileSync(join(directory, 'context.json'), raw);
        return sha(raw);
    }
    return { directory, receipt, scan, artifacts, context, seal, output: join(base, 'observation') };
}

// Exercise real parent and revision lookups in an isolated repository without refs or remotes.
export function dispatchFixture(t, jobs, wire, version = '97.0.0', slot = 'tree-spec-editor-core') {
    const root = process.cwd();
    const scratch = mkdtempSync(join(tmpdir(), 'dispatch-'));
    t.after(() => {
        process.chdir(root);
        rmSync(scratch, { recursive: true, force: true });
    });
    process.chdir(scratch);
    git('init', '--quiet', '--object-format=sha1');
    const files = ['.github/workflows/ci.yml', '.github/actions/setup-packages/action.yml', 'sonar-coverage.json',
        'yarn.lock', 'package.json', ...Object.values(paths).map(path => path + '/package.json'),
        'scripts/audit-dependencies.mjs',
        '.yarn/patches/picomatch-npm-4.0.7-2906b103fe.patch',
        'packages/editor/react/showcase/package-lock.json',
        'scripts/check-paths.mjs', 'scripts/release.mjs', 'scripts/release-policy.mjs', 'docs/release-baseline.json'];
    for (const file of files) {
        mkdirSync(dirname(file), { recursive: true });
        copyFileSync(join(root, file), file);
    }
    git('add', '.');
    const prior = git('commit-tree', git('write-tree'), '-m', 'before');
    const path = paths[slot] + '/package.json';
    const manifest = { ...read(path), version };
    writeFileSync(path, JSON.stringify(manifest, null, 2) + '\n');
    git('add', path);
    const tree = git('write-tree');
    const revision = git('commit-tree', tree, '-p', prior, '-m', 'after');
    const hashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))]));
    const tag = channel(version);
    const { approved, request } = wire(version, tag, manifest, revision, manifest.name);
    const b = bundle(t, { revision, tree, archives: { [slot]: approved.archive } });
    const { artifacts, context, receipt } = b;
    const baseline = read('docs/release-baseline.json');
    for (const p of receipt.packages) p.previous = baseline[p.name.slice('@signalsafe/'.length)];
    const pkg = receipt.packages.find(p => p.name === manifest.name);
    pkg.status = 'unpublished';
    artifacts.candidate = { [pkg.filename]: approved.archive };
    context.event = 'workflow_dispatch';
    context.conclusion = 'success';
    const repo = { full_name: context.repository };
    context.approval = {
        actorId: '13615806', actor: 'owner', triggeringActor: 'owner', createdAt: new Date(Date.now() - 8000).toISOString(),
        pull: { number: 7, merged: true, merge_commit_sha: revision, base: { ref: 'main', repo }, head: { repo },
            labels: [{ name: 'release:' + (tag === 'latest' ? 'stable' : tag) }] }, jobs: [...jobs],
    };
    const policy = {
        repo: context.repository.split('/')[1], candidate: manifest.name + '@' + version, approval: tag === 'latest' ? 'production' : 'prerelease',
        revision, runId: context.runId, pull: 7, required: jobs, inputsSHA256: sha(JSON.stringify(hashes)),
    };
    return { ...b, policy, manifest, hashes, request, approved };
}
