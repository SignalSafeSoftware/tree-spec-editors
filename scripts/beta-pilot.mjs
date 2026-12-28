import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { channel } from './release.mjs';
import { packages } from './workspaces.mjs';
import { stageGuard } from './stage.mjs';

const registry = 'https://registry.npmjs.org';
const digest = data => createHash('sha256').update(data).digest('hex');

function stableDependencies(pkg) {
    for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
        for (const [name, range] of Object.entries(pkg[field] ?? {})) {
            // Only ordinary numeric registry ranges. Reject beta pins even in alternatives.
            const numeric = /^(?:[~^=]|[<>]=?)?(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){0,2}$/;
            assert(typeof range === 'string' && range.split('||').every(part =>
                part.trim().split(/ +/).every(token => numeric.test(token))),
                'Review non-stable dependency ' + name);
        }
    }
}

export function requirePilot(plan, reservation, runNumber, now, productionSHA) {
    const {name, version, revision, channel: tag} = plan.approved;
    const workspace = packages.get(name);
    assert(workspace && workspace.pkg.version === version, 'Unknown staging candidate');
    assert.match(revision, /^[0-9a-f]{40}$/);
    assert.equal(channel(version), tag);
    if (tag === 'latest') {
        assert.equal(productionSHA, revision, 'Production staging paused');
        stableDependencies(workspace.pkg);
    } else {
        assert.equal(tag, 'beta');
    }
    assert.deepEqual(plan.args, ['npm', 'publish', '--staged', '--provenance', '--access', 'public', '--tag', tag, '--json']);
    assert(now < Date.parse('2027-01-02T00:00:00Z'), 'Backport review due');
    const {inventory: review} = reservation;
    assert.equal(review.observer, 'denverprogrammer');
    const age = now - Date.parse(review.observedAt);
    assert(age >= 0 && age < 3600000, 'Refresh the registry review');
    // One reservation per workflow run number, even for two dispatches of the same revision.
    assert.deepEqual(reservation, {
        revision, candidate: name + '@' + version, channel: tag, number: runNumber, inventory: review,
        tokenBypassDisabled: true, queueEmpty: true, independentReadbackReady: true,
    });
    assert.match(runNumber, /^[1-9]\d{0,15}$/);
    return workspace.dir;
}

async function submit(endpoint, body, authorization) {
    const response = await fetch(endpoint, {
        method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: {authorization, 'content-type': 'application/json'},
    });
    assert.equal(response.status, 201, 'Unconfirmed transfer. Reconcile the queue before any new attempt.');
    const {stageId} = await response.json();
    assert.match(stageId, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
    return stageId;
}

// Only the npm stage endpoint can receive package bytes. Never call Yarn's
// default transport for this POST, even on an ambiguous network failure.
export function pilotTransport(plan, directory, verify = stageGuard(plan)) {
    const {slug} = packages.get(plan.approved.name);
    const endpoint = registry + '/-/stage/package/@signalsafe%2f' + slug;
    const exchange = registry + '/-/npm/v1/oidc/token/exchange/package/@signalsafe%2f' + slug;
    let exchanged = false;
    let attempted = false;
    return (next, info) => async () => {
        const url = String(info.target);
        if (new URL(url).origin !== registry) {
            assert.equal(new URL(url).origin, new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL).origin);
            assert.equal(info.method, 'GET');
            return next();
        }
        assert.equal(info.method, 'POST');
        if (url === exchange) {
            assert(!exchanged && info.body === null);
            exchanged = true;
            return next();
        }
        assert(exchanged && !attempted && url === endpoint, 'Unauthorized registry operation');
        attempted = true;
        const authorization = info.headers.authorization;
        assert(typeof authorization === 'string' && /^Bearer [^\s]+$/.test(authorization), 'Missing OIDC authorization');
        const body = Buffer.from(JSON.stringify(info.body));
        const proof = await verify({method: 'POST', url, body});
        assert.equal(proof.provenanceVerified, true);
        assert.equal(proof.bodySHA256, digest(body));
        const save = (file, data) => writeFileSync(join(directory, file), data, {flag: 'wx', mode: 0o600});
        save('request.json', body);
        save('proof.json', JSON.stringify(proof));
        const stageId = await submit(endpoint, body, authorization);
        save('stage.json', JSON.stringify({stageId}));
        return {body: {stageId}};
    };
}
