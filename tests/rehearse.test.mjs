import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { rehearse } from '../scripts/rehearse.mjs';
import { packages } from '../scripts/workspaces.mjs';

function fixture(t) {
    const directory = mkdtempSync(join(tmpdir(), 'rehearse-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const revision = 'a'.repeat(40);
    const baseline = {};
    const versions = {};
    const selected = [];
    const plan = { packages: [] };
    for (const { pkg, slug } of packages.values()) {
        const { name, version } = pkg;
        const tag = slug + '/v' + version;
        selected.push(slug);
        baseline[slug] = { version, gitHead: revision, sha256: 'b'.repeat(64) };
        plan.packages.push({ name, version, tag, requires: [] });
        const dir = join(directory, slug);
        mkdirSync(dir);
        const filename = 'signalsafe-' + slug + '-' + version + '.tgz';
        const digest = createHash('sha256').update(name).digest('hex');
        writeFileSync(join(dir, filename), name);
        writeFileSync(join(dir, 'packed.json'), JSON.stringify(pkg));
        writeFileSync(join(dir, 'SHA256SUMS'), digest + '  ./' + filename + '\n');
        writeFileSync(join(dir, 'revision.txt'), revision);
        versions[slug] = [version];
    }
    const [first, second] = plan.packages;
    second.requires.push({ name: first.name, range: first.version });
    return { directory, revision, plan, baseline, versions, selected, tags: [] };
}

test('ordered family and independent receipts distinguish occupied and unused versions', (t) => {
    const input = fixture(t);
    const [first, second] = input.selected;
    const all = rehearse(input);
    assert.equal(all.publish, false);
    assert.equal(all.packages.length, input.selected.length);
    assert(all.packages.every((item) => item.status === 'occupied'));
    const single = rehearse({ ...input, target: second });
    assert.deepEqual(single.packages, [all.packages[1]]);
    const prior = '0.0.0';
    input.baseline[first].version = prior;
    input.versions[first] = [prior];
    const [candidate] = rehearse(input).packages;
    assert.equal(candidate.status, 'unpublished');
    assert.equal(
        candidate.integrity,
        'sha512-' + createHash('sha512').update(candidate.name).digest('base64'),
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
    input.versions[first].push('99.0.0');
    assert.throws(() => rehearse(input), /Refresh/);
    assert.throws(() => rehearse({ ...input, target: input.selected[1] }), /Refresh/);
    input.versions[first].pop();
    overwrite('SHA256SUMS', '');
    assert.throws(() => rehearse(input), /digest/);
    overwrite('packed.json', '{}');
    assert.throws(() => rehearse(input), /packed name/);
    overwrite('unexpected.tgz', '');
    check({});
});
