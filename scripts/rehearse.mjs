import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import semver from 'semver';
import { systemTarCommand } from './package-archive.mjs';
import { packages, paths } from './workspaces.mjs';

function archiveEvidence(dir, pkg, revision, runId, runAttempt) {
    const filename = pkg.name.slice(1).replace('/', '-') + '-' + pkg.version + '.tgz';
    assert.deepEqual(
        readdirSync(dir).filter((file) => file.endsWith('.tgz')),
        [filename],
    );
    assert.equal(readFileSync(join(dir, 'revision.txt'), 'utf8').trim(), revision);
    if (runId !== null || runAttempt !== null) {
        assert.match(runId, /^[1-9]\d*$/);
        assert.match(runAttempt, /^[1-9]\d*$/);
        assert.equal(readFileSync(join(dir, 'run.txt'), 'utf8').trim(), runId + '/' + runAttempt, 'Wrong producer run');
    }
    const bytes = readFileSync(join(dir, filename));
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const sums = readFileSync(join(dir, 'SHA256SUMS'), 'utf8').split('\n');
    assert(sums.includes(sha256 + '  ./' + filename), 'Unverified archive digest');
    const manifest = JSON.parse(execFileSync(systemTarCommand(), ['-xzOf', '-', 'package/package.json'], {
        input: bytes,
        encoding: 'utf8',
    }));
    for (const key of [
        'name',
        'version',
        'exports',
        'engines',
        'publishConfig',
        'repository',
        'dependencies',
        'optionalDependencies',
        'peerDependencies',
        'peerDependenciesMeta',
    ]) {
        assert.deepEqual(manifest[key], pkg[key], 'Unexpected packed ' + key);
    }
    return { filename, sha256, integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64') };
}

function registryStatus(previous, version, { versions, latest, integrity }) {
    assert.match(previous.gitHead, /^[a-f0-9]{40}$/);
    assert.match(previous.sha256, /^[a-f0-9]{64}$/);
    assert.match(previous.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/);
    assert.equal(integrity, previous.integrity, 'Unexpected npm archive integrity');
    assert.equal(latest, previous.version, 'Unexpected npm latest tag');
    assert(versions.includes(previous.version), 'Missing registry baseline');
    assert.equal(semver.maxSatisfying(versions, '*'), previous.version, 'Refresh the registry baseline');
    assert(semver.gte(version, previous.version), 'Version regression');
    return versions.includes(version) ? 'occupied' : 'unpublished';
}

export function rehearse({
    plan, baseline, directory, revision, selected, target, tags, registry, runId = null, runAttempt = null,
}) {
    assert.match(revision, /^[a-f0-9]{40}$/);
    assert.deepEqual(new Set(Object.keys(baseline)), new Set(Object.keys(paths)));
    assert.deepEqual(new Set(readdirSync(directory)), new Set(selected));
    const statuses = new Map();
    for (const { slug, pkg } of packages.values()) {
        statuses.set(slug, registryStatus(baseline[slug], pkg.version, registry[slug]));
    }
    const pending = new Set(target ? [target] : selected);
    assert(pending.size > 0, 'Empty rehearsal');
    if (target) assert(selected.includes(target), 'Missing rehearsal target');
    const receipts = [];
    for (const entry of plan.packages) {
        const { name, version, tag, requires } = entry;
        const { pkg, slug } = packages.get(name);
        if (!pending.delete(slug)) continue;
        const dir = join(directory, slug);
        assert.equal(version, pkg.version);
        assert.equal(tag, slug + '/v' + version);
        assert(!tags.includes(tag), 'Release tag already exists');
        const dependencies = requires.map((edge) => {
            const sibling = packages.get(edge.name).slug;
            const resolved =
                receipts.find((item) => item.name === edge.name)?.version ?? baseline[sibling].version;
            assert(semver.satisfies(resolved, edge.range), 'Unsatisfied prerequisite ' + edge.name);
            return { ...edge, resolved };
        });
        const previous = baseline[slug];
        const status = statuses.get(slug);
        const archive = archiveEvidence(dir, pkg, revision, runId, runAttempt);
        receipts.push({ name, version, tag, requires: dependencies, previous, status, ...archive });
    }
    assert.equal(pending.size, 0, 'Incomplete release plan');
    return { publish: false, revision, runId, runAttempt, packages: receipts };
}
