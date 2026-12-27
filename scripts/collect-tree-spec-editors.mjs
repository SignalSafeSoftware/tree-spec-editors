// Run on a trusted reader, separate from both the candidate and the offline signer.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const repository = 'SignalSafeSoftware/tree-spec-editors';
const repositoryID = '1513343446';
const ownerID = '274973613';
const workflow = '.github/workflows/ci.yml';
const workflowID = '469915063';
const packages = [
    'tree-spec-editor-react',
    'tree-spec-editor-core',
    'tree-spec-editor',
    'tree-spec-editor-theme-bootstrap',
];
const limit = 16 * 1024 * 1024;
const digest = data => createHash('sha256').update(data).digest('hex');

function matchRun(run, revision, runId, attempt, event) {
    assert.equal(run.id, Number(runId));
    assert.equal(run.run_attempt, Number(attempt));
    assert.equal(run.repository.id, Number(repositoryID));
    assert.equal(run.head_repository.id, Number(repositoryID));
    assert.equal(run.head_sha, revision);
    assert.equal(run.head_branch, 'main');
    assert.equal(run.event, event);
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
    return collectRun(directory, revision, runId, attempt, execute, 'push');
}

export function collectDispatch(directory, revision, runId, execute = execFileSync) {
    return collectRun(directory, revision, runId, '1', execute, 'workflow_dispatch');
}

function dispatchDetails(json, runPath, run, revision) {
    assert.equal(run.actor.id, 13615806);
    assert.equal(run.triggering_actor.id, run.actor.id);
    assert.equal(run.conclusion, 'success');
    const listing = json(runPath + '/attempts/1/jobs?per_page=100');
    assert.equal(listing.jobs.length, listing.total_count);
    const jobs = listing.jobs.map(job => {
        assert.equal(job.run_id, run.id);
        assert.equal(job.run_attempt, 1);
        assert.equal(job.head_sha, revision);
        assert.equal(job.status, 'completed');
        assert.equal(job.conclusion, 'success');
        return job.name;
    }).sort();
    const pulls = json('/commits/' + revision + '/pulls?per_page=100');
    assert(pulls.length < 100);
    const matches = pulls.filter(pr => pr.merged_at && pr.merge_commit_sha === revision && pr.base.ref === 'main');
    assert.equal(matches.length, 1);
    const number = matches[0].number;
    assert(Number.isSafeInteger(number) && number > 0);
    const pr = json('/pulls/' + number);
    assert.equal(pr.number, number);
    assert.equal(pr.base.repo.id, Number(repositoryID));
    assert.equal(pr.head.repo.id, Number(repositoryID));
    return {
        actorId: String(run.actor.id), actor: run.actor.login, triggeringActor: run.triggering_actor.login,
        createdAt: run.created_at, jobs,
        pull: { number, merged: pr.merged, merge_commit_sha: pr.merge_commit_sha,
            base: { ref: pr.base.ref, repo: { full_name: pr.base.repo.full_name } },
            head: { repo: { full_name: pr.head.repo.full_name } }, labels: pr.labels.map(({ name }) => ({ name })) },
    };
}

function collectRun(directory, revision, runId, attempt, execute, event) {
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
    matchRun(run, revision, runId, attempt, event);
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
    const dispatch = event === 'workflow_dispatch';
    const slots = {
        ...(dispatch ? { candidate: 'yarn-candidate-' + runId + '-' + attempt } : {}),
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
        event, ref: 'refs/heads/main', conclusion: run.conclusion, artifacts,
        ...(dispatch ? { approval: dispatchDetails(json, runPath, run, revision) } : {}),
    });
    save('context.json', context);
    return digest(context);
}
