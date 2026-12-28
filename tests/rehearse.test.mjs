import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { prerelease } from 'semver';
import { systemTarCommand } from '../scripts/package-archive.mjs';
import { rehearse } from '../scripts/rehearse.mjs';
import { packages, read } from '../scripts/workspaces.mjs';

function pack(dir, filename, manifest) {
    mkdirSync(join(dir, 'package'), { recursive: true });
    writeFileSync(join(dir, 'package/package.json'), JSON.stringify(manifest));
    const bytes = execFileSync(systemTarCommand(), ['-czf', '-', 'package/package.json'], { cwd: dir });
    const digest = createHash('sha256').update(bytes).digest('hex');
    writeFileSync(join(dir, filename), bytes);
    writeFileSync(join(dir, 'SHA256SUMS'), digest + '  ./' + filename + '\n');
}

function fixture(t) {
    const directory = mkdtempSync(join(tmpdir(), 'rehearse-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const revision = 'a'.repeat(40);
    const published = read('docs/release-baseline.json');
    const baseline = {};
    const registry = {};
    const integrity = 'sha512-' + createHash('sha512').update('baseline').digest('base64');
    const selected = [];
    const plan = { packages: [] };
    for (const { pkg, slug } of packages.values()) {
        const { name, version } = pkg;
        const tag = slug + '/v' + version;
        selected.push(slug);
        const latest = prerelease(version) ? published[slug].version : version;
        baseline[slug] = { version: latest, integrity, gitHead: revision, sha256: 'b'.repeat(64) };
        plan.packages.push({ name, version, tag, requires: [] });
        const dir = join(directory, slug);
        mkdirSync(dir);
        const filename = 'signalsafe-' + slug + '-' + version + '.tgz';
        pack(dir, filename, pkg);
        writeFileSync(join(dir, 'run.txt'), '123/2\n');
        writeFileSync(join(dir, 'revision.txt'), revision);
        registry[slug] = { latest, versions: [...new Set([latest, version])], integrity };
    }
    const [first, second] = plan.packages;
    second.requires.push({ name: first.name, range: baseline[selected[0]].version + ' || ' + first.version });
    return { directory, revision, plan, baseline, registry, selected, tags: [] };
}

test('ordered family and independent receipts distinguish occupied and unused versions', (t) => {
    const input = fixture(t);
    const [first, second] = input.selected;
    const all = rehearse(input);
    assert.equal(all.publish, false);
    assert.equal(all.runId, null);
    assert.equal(all.runAttempt, null);
    assert.equal(all.packages.length, input.selected.length);
    assert(all.packages.every((item) => item.status === 'occupied'));
    const single = rehearse({ ...input, target: second });
    const sibling = all.packages[1];
    assert.equal(sibling.requires[0].resolved, all.packages[0].version);
    assert.deepEqual(single.packages, [{
        ...sibling,
        requires: [{ ...sibling.requires[0], resolved: input.baseline[first].version }],
    }]);
    const prior = '0.0.0';
    input.baseline[first].version = prior;
    input.registry[first].latest = prior;
    input.registry[first].versions = [prior];
    const [candidate] = rehearse(input).packages;
    assert.equal(candidate.status, 'unpublished');
    assert.equal(
        candidate.integrity,
        'sha512-' + createHash('sha512').update(readFileSync(join(input.directory, first, candidate.filename))).digest('base64'),
    );
    assert.throws(() => rehearse({ ...input, target: second }), /Unsatisfied prerequisite/);
});

test('rejects unknown, incomplete, stale, mismatched and already tagged inputs', (t) => {
    const input = fixture(t);
    const [first] = input.selected;
    const [entry] = input.plan.packages;
    const check = (overrides) => assert.throws(() => rehearse({ ...input, ...overrides }));
    check({ target: '../other' });
    check({ revision: 'c'.repeat(40) });
    check({ baseline: {} });
    check({ plan: { packages: [] } });
    check({ tags: [entry.tag] });
    check({ selected: [] });
    const overwrite = (name, value) => writeFileSync(join(input.directory, first, name), value);
    input.registry[first].versions.push('99.0.0');
    assert.throws(() => rehearse(input), /Refresh/);
    assert.throws(() => rehearse({ ...input, target: input.selected[1] }), /Refresh/);
    input.registry[first].versions.pop();
    overwrite('SHA256SUMS', '');
    assert.throws(() => rehearse(input), /digest/);
    const filename = 'signalsafe-' + first + '-' + entry.version + '.tgz';
    pack(join(input.directory, first), filename, {});
    assert.throws(() => rehearse(input), /packed name/);
    overwrite('unexpected.tgz', '');
    check({});
});

test('checks the producer run, attempt and published baseline before issuing a receipt', (t) => {
    const input = { ...fixture(t), runId: '123', runAttempt: '2' };
    const receipt = rehearse(input);
    assert.equal(receipt.runId, '123');
    assert.equal(receipt.runAttempt, '2');
    assert.throws(() => rehearse({ ...input, runAttempt: '1' }), /Wrong producer/);
    assert.throws(() => rehearse({ ...input, runId: '456' }), /Wrong producer/);
    assert.throws(() => rehearse({ ...input, runId: undefined }));
    assert.throws(() => rehearse({ ...input, runAttempt: '0' }));
    const current = input.registry[input.selected[0]];
    current.latest = '0.0.0';
    assert.throws(() => rehearse(input), /latest tag/);
    current.integrity = 'tampered';
    assert.throws(() => rehearse(input), /archive integrity/);
});
