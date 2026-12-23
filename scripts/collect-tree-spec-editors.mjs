// Run on a trusted reader, separate from both the candidate and the offline signer.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const repository = 'SignalSafeSoftware/tree-spec-editors';
const repositoryID = '1503420474';
const ownerID = '274973613';
const workflow = '.github/workflows/ci.yml';
const workflowID = '460518358';
const packages = [
    'tree-spec-editor-react',
    'tree-spec-editor-core',
    'tree-spec-editor',
    'tree-spec-editor-theme-bootstrap',
];
const limit = 16 * 1024 * 1024;
const digest = data => createHash('sha256').update(data).digest('hex');

function matchRun(run, revision, runId, attempt) {
    assert.equal(run.id, Number(runId));
    assert.equal(run.run_attempt, Number(attempt));
    assert.equal(run.repository.id, Number(repositoryID));
    assert.equal(run.head_repository.id, Number(repositoryID));
    assert.equal(run.head_sha, revision);
    assert.equal(run.head_branch, 'main');
    assert.equal(run.event, 'push');
    assert.equal(run.path, workflow);
    assert.equal(run.workflow_id, Number(workflowID));
    assert.equal(run.status, 'completed');
    assert(['failure', 'success'].includes(run.conclusion));
}

function checkedArtifact(item, revision, runId) {
    assert(Number.isSafeInteger(item.id) && item.id > 0);
    assert.equal(item.expired, false);
    assert(Date.parse(item.expires_at) > Date.now());
    assert(Number.isSafeInteger(item.size_in_bytes) && item.size_in_bytes > 0 && item.size_in_bytes <= limit);
    const run = item.workflow_run;
    assert.equal(run.id, Number(runId));
    assert.equal(run.repository_id, Number(repositoryID));
    assert.equal(run.head_repository_id, Number(repositoryID));
    assert.equal(run.head_branch, 'main');
    assert.equal(run.head_sha, revision);
    return { id: String(item.id), digest: item.digest };
}

export function collect(directory, revision, runId, attempt, execute = execFileSync) {
    assert.match(revision, /^[0-9a-f]{40}$/);
    for (const value of [runId, attempt]) {
        assert.match(value, /^[1-9]\d*$/);
        assert(Number.isSafeInteger(Number(value)));
    }
    const get = path => execute('gh', ['api', '--hostname', 'github.com', '--method', 'GET', 'repos/' + repository + path],
        { maxBuffer: limit, timeout: 60000, stdio: ['ignore', 'pipe', 'ignore'] });
    const json = path => JSON.parse(get(path));
    const runPath = '/actions/runs/' + runId;
    const repo = json('');
    assert.equal(repo.id, Number(repositoryID));
    assert.equal(repo.owner.id, Number(ownerID));
    assert.equal(repo.full_name, repository);
    assert.equal(repo.default_branch, 'main');
    assert.equal(repo.private, true);
    assert.equal(repo.archived, false);
    assert.equal(repo.fork, false);
    const run = json(runPath);
    matchRun(run, revision, runId, attempt);
    const main = json('/branches/main');
    assert.equal(main.protected, true);
    assert.equal(main.commit.sha, revision);
    const tree = main.commit.commit.tree.sha;
    assert.match(tree, /^[0-9a-f]{40}$/);

    const list = json(runPath + '/artifacts?per_page=100');
    assert.equal(list.artifacts.length, list.total_count, 'Incomplete artifact listing');
    mkdirSync(directory, { mode: 0o700 });
    const save = (name, data) => writeFileSync(join(directory, name), data, { flag: 'wx', mode: 0o600 });
    const artifacts = {};
    const ids = new Set();
    const slots = {
        ...Object.fromEntries(packages.map(slug => [slug, 'candidate-' + slug + '-' + revision])),
        receipt: 'rehearsal-' + runId + '-' + attempt,
        scan: 'sonar-completion-' + runId + '-' + attempt,
    };
    for (const [key, name] of Object.entries(slots)) {
        const items = list.artifacts.filter(item => item.name === name);
        assert.equal(items.length, 1, 'Expected one matching ' + key + ' artifact');
        const [item] = items;
        artifacts[key] = checkedArtifact(item, revision, runId);
        assert(!ids.has(item.id), 'Duplicate artifact ID');
        ids.add(item.id);
        const zip = get('/actions/artifacts/' + item.id + '/zip');
        assert.equal(zip.length, item.size_in_bytes);
        assert.equal('sha256:' + digest(zip), item.digest);
        save(key + '.zip', zip);
    }
    // Write the context last. A partial download never creates a usable evidence set.
    const context = JSON.stringify({
        repository, repositoryID, ownerID, revision, tree, runId, runAttempt: attempt, workflow, workflowID,
        event: 'push', ref: 'refs/heads/main', conclusion: run.conclusion, artifacts,
    });
    save('context.json', context);
    return digest(context);
}
