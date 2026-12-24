import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { paths } from '../scripts/workspaces.mjs';
import { collect, collectDispatch } from '../scripts/collect-tree-spec-editors.mjs';

const packages = Object.keys(paths);
const revision = 'a'.repeat(40);
const tree = 'b'.repeat(40);
const repoID = 1503420474;
const repository = 'SignalSafeSoftware/tree-spec-editors';
const sha = data => createHash('sha256').update(data).digest('hex');
const bytes = id => Buffer.from([0x50, 0x4b, 0xff, id]);

function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), 'tree-spec-editors-collect-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const directory = join(root, 'private');
    const repo = {
        full_name: repository, id: repoID, owner: { id: 274973613 },
        default_branch: 'main', private: true, archived: false, fork: false,
    };
    const main = { protected: true, commit: { sha: revision, commit: { tree: { sha: tree } } } };
    const run = {
        id: 53, run_attempt: 2, head_sha: revision, head_branch: 'main',
        workflow_id: 460518358, path: '.github/workflows/ci.yml', event: 'push',
        status: 'completed', conclusion: 'failure', repository: repo, head_repository: repo,
    };
    const artifacts = [
        ...packages.map(slug => 'candidate-' + slug + '-' + revision), 'rehearsal-53-2', 'sonar-completion-53-2',
    ].map(
        (name, index) => ({
            id: index + 1, name, expired: false, expires_at: '2999-12-31T12:00:00Z',
            size_in_bytes: 4, digest: 'sha256:' + sha(bytes(index + 1)),
            workflow_run: { id: 53, repository_id: repoID, head_repository_id: repoID, head_branch: 'main', head_sha: revision },
        }),
    );
    const listing = { artifacts, total_count: artifacts.length };
    const routes = { '': repo, '/branches/main': main, '/actions/runs/53': run, '/actions/runs/53/artifacts?per_page=100': listing };
    const execute = (command, args, options) => {
        assert.equal(command, 'gh');
        const path = args.at(-1).slice(('repos/' + repository).length);
        assert.deepEqual(args, ['api', '--hostname', 'github.com', '--method', 'GET', 'repos/' + repository + path]);
        assert.equal(options.maxBuffer, 16 * 1024 * 1024);
        const zip = /^\/actions\/artifacts\/([1-9])\/zip$/.exec(path);
        if (zip) return bytes(Number(zip[1]));
        assert(Object.hasOwn(routes, path), path);
        return Buffer.from(JSON.stringify(routes[path]));
    };
    return { execute, routes, directory, repo, main, run, artifacts, listing, read: () => collect(directory, revision, '53', '2', execute) };
}

test('private collection preserves the failed run, all original ZIPs and a separate context pin', t => {
    const { directory, read, artifacts } = fixture(t);
    const fingerprint = read();
    const context = readFileSync(join(directory, 'context.json'));
    assert.equal(sha(context), fingerprint);
    const slots = [...packages, 'receipt', 'scan'];
    assert.deepEqual(readdirSync(directory).sort(), ['context.json', ...slots.map(slot => slot + '.zip')].sort());
    assert.equal(statSync(directory).mode & 0o077, 0);
    for (const filename of readdirSync(directory)) assert.equal(statSync(join(directory, filename)).mode & 0o077, 0);
    assert.deepEqual(JSON.parse(context), {
        repository, repositoryID: '1503420474', ownerID: '274973613', revision, tree, runId: '53', runAttempt: '2',
        workflow: '.github/workflows/ci.yml', workflowID: '460518358', event: 'push', ref: 'refs/heads/main',
        conclusion: 'failure', artifacts: Object.fromEntries(slots.map((slot, i) => {
            assert.deepEqual(readFileSync(join(directory, slot + '.zip')), bytes(i + 1));
            return [slot, { id: String(i + 1), digest: artifacts[i].digest }];
        })),
    });
    assert.throws(read, { code: 'EEXIST' });
});

test('reject invalid run selectors before invoking gh', () => {
    for (const id of ['1/zip', '0', '01', '123456789012345678', 1]) {
        assert.throws(() => collect('unused', revision, id, '2', () => assert.fail('unexpected invocation')), /string|match|SafeInteger/i);
    }
});

test('reject substituted sources, expired, ambiguous or mismatched artifacts without sealing a partial set', t => {
    for (const change of [
        o => { o.repo.private = false; }, o => { o.repo.owner.id++; }, o => { o.repo.fork = true; },
        o => { o.main.protected = false; }, o => { o.main.commit.sha = tree; }, o => { o.run.run_attempt++; },
        o => { o.run.workflow_id++; }, o => { o.run.head_repository = { id: 1 }; }, o => { o.run.event = 'pull_request'; },
        o => { o.listing.total_count++; }, o => { o.artifacts.at(-2).name = 'rehearsal-53-1'; },
        o => { o.artifacts[1].name = o.artifacts[0].name; }, o => { o.artifacts[1].id = 1; },
        o => { o.artifacts[3].workflow_run.id++; }, o => { o.artifacts[0].workflow_run.head_sha = tree; },
        o => { o.artifacts[2].expired = true; }, o => { o.artifacts[2].expires_at = '2000-01-01T00:00:00Z'; },
        o => { o.artifacts[0].size_in_bytes = 0; }, o => { o.artifacts[0].size_in_bytes = 1; },
        o => { o.artifacts[0].size_in_bytes = 20_000_000; }, o => { o.artifacts[0].id = -1; },
        o => { o.artifacts[4].digest = o.artifacts[0].digest; },
    ]) {
        const source = fixture(t);
        change(source);
        assert.throws(source.read, assert.AssertionError, change.toString());
        assert(!existsSync(join(source.directory, 'context.json')));
    }
});

function dispatch(t) {
    const { run, repo, artifacts, routes, listing, directory, execute } = fixture(t);
    const actor = { id: 13615806, login: 'owner' };
    Object.assign(run, { run_attempt: 1, event: 'workflow_dispatch', conclusion: 'success',
        actor, triggering_actor: actor, created_at: '2026-12-22T09:00:00Z' });
    for (const item of artifacts) item.name = item.name.replace('-53-2', '-53-1');
    artifacts.push({ ...artifacts[0], id: 7, name: 'yarn-candidate-53-1', digest: 'sha256:' + sha(bytes(7)) });
    listing.total_count++;
    const job = { name: 'tree-spec-editor-core (Node 24)', run_id: 53, run_attempt: 1,
        head_sha: revision, status: 'completed', conclusion: 'success' };
    routes['/actions/runs/53/attempts/1/jobs?per_page=100'] = { total_count: 1, jobs: [job] };
    const pr = { number: 9, merged_at: run.created_at, merged: true, merge_commit_sha: revision,
        base: { ref: 'main', repo }, head: { repo }, labels: [{ name: 'release:stable' }] };
    routes['/commits/' + revision + '/pulls?per_page=100'] = [pr, { merged_at: null }];
    routes['/pulls/9'] = pr;
    return { run, pr, directory, job, read: () => collectDispatch(directory, revision, '53', execute) };
}

test('dispatch collection binds owner, approval, completed jobs and the selected tarball', t => {
    const { directory, read } = dispatch(t);
    const pin = read();
    const bytes = readFileSync(join(directory, 'context.json'));
    assert.equal(pin, sha(bytes));
    const { artifacts, approval } = JSON.parse(bytes);
    assert.equal(artifacts.candidate.id, '7');
    assert.deepEqual(approval.jobs, ['tree-spec-editor-core (Node 24)']);
    assert.equal(approval.pull.number, 9);
    for (const mutate of [
        o => { o.run.triggering_actor = { id: 2 }; }, o => { o.pr.merged_at = null; },
        o => { o.run.conclusion = 'failure'; }, o => { o.job.conclusion = 'skipped'; },
    ]) {
        const source = dispatch(t);
        mutate(source);
        assert.throws(source.read);
        assert(!existsSync(join(source.directory, 'context.json')));
    }
});
