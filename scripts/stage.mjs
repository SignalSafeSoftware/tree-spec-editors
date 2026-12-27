// The dispatch job is read-only. Never invoke a signing or registry operation in replay.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { approve, replay, verifyDispatch } from './release.mjs';
import { successor } from './release-policy.mjs';
import { verifyPublicTransfer } from './public-transfer.mjs';
import { isDeepStrictEqual } from 'node:util';
import { readStageEvidence } from './stage-readback.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// Use the byte digest from the producer, never a seal from the downloaded archive.
export function bindRelease(env, main, event, pr, receiptBytes) {
    verifyDispatch(env, event);
    assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted');
    assert.equal(pr.head.repo.id, successor.id);
    assert.equal(pr.base.repo.id, successor.id);
    for (const id of [env.GITHUB_RUN_ID, env.RECEIPT_ID, env.CANDIDATE_ID]) assert.match(id, /^[1-9]\d{0,19}$/);
    assert.notEqual(env.RECEIPT_ID, env.CANDIDATE_ID);
    assert.equal(hash(receiptBytes), env.RECEIPT_SHA);
    const receipt = JSON.parse(receiptBytes);
    const tag = approve(env, main, pr, receipt);
    return {tag, receipt};
}

export function stagePlan(env, main) {
    const dir = env.RUNNER_TEMP;
    const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH));
    const pr = JSON.parse(readFileSync(join(dir, 'pr.json')));
    const bytes = readFileSync(join(dir, 'evidence/rehearsal.json'));
    const {tag, receipt} = bindRelease(env, main, event, pr, bytes);
    const approved = replay(join(dir, 'candidate'), receipt, {...env, DIST_TAG: tag});
    return Object.freeze({
        decision: 'hold', publish: false, staged: false, approved, runId: receipt.runId,
        receiptSHA256: env.RECEIPT_SHA, receiptId: env.RECEIPT_ID, candidateId: env.CANDIDATE_ID,
        args: Object.freeze(['npm', 'publish', '--staged', '--provenance', '--access', 'public', '--tag', tag, '--json']),
    });
}

// Consume a single final request, including failed attempts. Never retry or send it
// through Yarn's default executor. There is no writer in the rehearsal workflow.
export function stageGuard(plan) {
    let consumed = false;
    return async request => {
        assert(!consumed, 'Stage request already consumed');
        consumed = true;
        const {method, url} = request;
        const proof = await verifyPublicTransfer(plan.approved, request, plan.runId);
        assert(request.method === method && request.url === url, 'Changed stage destination');
        checkBinding(plan, request, proof);
        return proof;
    };
}

// Recheck caller-owned objects after asynchronous trust and registry operations.
function checkBinding(plan, request, proof) {
    assert.equal(plan.runId, proof.runId);
    for (const key of ['name', 'version', 'channel', 'revision', 'sha256', 'integrity']) {
        assert.equal(plan.approved[key], proof[key]);
    }
    assert.equal(hash(plan.approved.archive), proof.sha256);
    assert.equal(hash(request.body), proof.bodySHA256);
}

// The maintainer independently verifies the original POST again. Never take a
// CI-supplied provenanceVerified boolean as evidence for approval.
export async function reviewStage(plan, request, response, review) {
    const {method, url} = request;
    const receipt = structuredClone(response);
    const context = {...review};
    const proof = await stageGuard(plan)(request);
    assert.equal(context.runId, proof.runId, 'Unexpected maintainer review run');
    const {shasum} = JSON.parse(request.body).versions[proof.version].dist;
    const {stageId, registryBundleSHA256} = await readStageEvidence(plan.approved, receipt, context, shasum);
    checkBinding(plan, request, proof);
    assert(request.method === method && request.url === url, 'Changed stage destination');
    assert(isDeepStrictEqual(receipt, response) && isDeepStrictEqual(context, review), 'Changed review inputs');
    if (registryBundleSHA256 !== null) assert.equal(registryBundleSHA256, proof.bundleSHA256, 'Staged signature differs');
    const {name, version, channel, revision, runId, sha256, integrity, bodySHA256, bundleSHA256} = proof;
    return Object.freeze({decision: 'hold', publish: false, approval: false, postPublicationRequired: true,
        stageId, name, version, channel, revision, runId, sha256, integrity, bodySHA256, bundleSHA256,
        registryBundle: registryBundleSHA256 === null ? 'unavailable' : 'matched'});
}
