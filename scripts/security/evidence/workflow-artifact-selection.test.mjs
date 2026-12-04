import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { effectiveArtifactName, readWorkflowArtifactSelection, validateWorkflowArtifactSelection } from './workflow-artifact-selection.mjs';
import { buildWorkflowArtifactName } from './workflow-artifact-name.mjs';

const identity = {
  repository: 'owner/repo', repositoryId: '44', runId: '44', aggregationAttempt: 2,
  testedGitSha: 'a'.repeat(40), workflowHeadSha: 'b'.repeat(40),
  eventName: 'pull_request', workflowRef: 'refs/pull/42/merge',
  pullRequest: {
    number: '42', headSha: 'b'.repeat(40), baseSha: 'c'.repeat(40),
    headRepository: 'owner/repo', headRepositoryId: '44',
    baseRepository: 'owner/repo', baseRepositoryId: '44',
  },
};
const entry = {
  artifactBase: 'npm-audit',
  artifactName: buildWorkflowArtifactName('npm-audit', { runId: '44', runAttempt: 1, testedGitSha: identity.testedGitSha }),
  artifactId: '12',
  archiveDigest: `sha256:${'b'.repeat(64)}`,
  sizeInBytes: 120,
  producerJobId: 'frontend-dependency-audit',
  producerJobRunId: '123',
  producerJobName: 'Frontend npm Audit',
  producerAttempt: 1,
  producerStatus: 'completed',
  producerConclusion: 'success',
  testedGitSha: identity.testedGitSha,
  workflowHeadSha: identity.workflowHeadSha,
  eventName: identity.eventName,
  repositoryId: identity.repositoryId,
  runId: identity.runId,
  downloadGroup: 'platform',
  download: true,
  producerOutput: false,
};
const manifest = {
  schemaVersion: 2,
  repository: identity.repository,
  repositoryId: identity.repositoryId,
  runId: identity.runId,
  aggregationAttempt: identity.aggregationAttempt,
  testedGitSha: identity.testedGitSha,
  workflowHeadSha: identity.workflowHeadSha,
  eventName: identity.eventName,
  workflowRef: identity.workflowRef,
  pullRequest: identity.pullRequest,
  workflowRun: {
    id: identity.runId, runAttempt: identity.aggregationAttempt, eventName: identity.eventName,
    headSha: identity.workflowHeadSha, repository: identity.repository, repositoryId: identity.repositoryId,
    headRepository: identity.pullRequest.headRepository, headRepositoryId: identity.pullRequest.headRepositoryId,
    mergeCommitParents: [identity.pullRequest.baseSha, identity.pullRequest.headSha],
  },
  selectedArtifacts: [entry],
};

test('accepts a prior successful PR producer while retaining original head and tested merge SHA separately', () => {
  const selected = validateWorkflowArtifactSelection(manifest, identity);
  assert.equal(effectiveArtifactName(selected, 'npm-audit'), entry.artifactName);
  assert.equal(selected.get('npm-audit').testedGitSha, identity.testedGitSha);
  assert.equal(selected.get('npm-audit').workflowHeadSha, identity.workflowHeadSha);
  assert.notEqual(identity.testedGitSha, identity.workflowHeadSha);
});

test('rejects identity fields tampered independently of the manifest', () => {
  for (const [field, value] of [
    ['repository', 'other/repo'], ['repositoryId', '45'], ['runId', '45'],
    ['aggregationAttempt', 3], ['testedGitSha', 'd'.repeat(40)], ['workflowHeadSha', 'e'.repeat(40)],
    ['eventName', 'push'], ['workflowRef', 'refs/pull/43/merge'],
  ]) {
    assert.throws(() => validateWorkflowArtifactSelection(manifest, { ...identity, [field]: value }), new RegExp(field));
  }
  assert.throws(() => validateWorkflowArtifactSelection({ ...manifest, pullRequest: { ...identity.pullRequest, headSha: 'f'.repeat(40) } }, identity), /pullRequest/);
  assert.throws(() => validateWorkflowArtifactSelection({
    ...manifest, workflowRun: { ...manifest.workflowRun, headSha: identity.testedGitSha },
  }, identity), /workflowRun.headSha/);
  assert.throws(() => validateWorkflowArtifactSelection({ ...manifest, schemaVersion: 1 }, identity), /schema version 2/);
});

test('rejects duplicate, unsuccessful, out-of-range-attempt, and tampered selected producer entries', () => {
  assert.throws(() => validateWorkflowArtifactSelection({ ...manifest, selectedArtifacts: [entry, entry] }, identity), /invalid, ambiguous/);
  assert.throws(() => validateWorkflowArtifactSelection({ ...manifest, selectedArtifacts: [{ ...entry, producerConclusion: 'failure' }] }, identity), /invalid, ambiguous/);
  assert.throws(() => validateWorkflowArtifactSelection({ ...manifest, selectedArtifacts: [{ ...entry, producerAttempt: 3 }] }, identity), /invalid, ambiguous/);
  assert.throws(() => validateWorkflowArtifactSelection({ ...manifest, selectedArtifacts: [{ ...entry, producerAttempt: 0 }] }, identity), /invalid, ambiguous/);
  assert.throws(() => validateWorkflowArtifactSelection({ ...manifest, selectedArtifacts: [{ ...entry, archiveDigest: null }] }, identity), /invalid, ambiguous/);
  assert.throws(() => validateWorkflowArtifactSelection({ ...manifest, selectedArtifacts: [{ ...entry, workflowHeadSha: 'f'.repeat(40) }] }, identity), /invalid, ambiguous/);
});

test('reader verifies resolver hash over the exact manifest bytes before accepting identity', () => {
  const root = mkdtempSync(join(tmpdir(), 'fdp-selection-manifest-'));
  try {
    const path = join(root, 'artifact-selection.json');
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
    const bytes = readFileSync(path);
    const manifestSha256 = createHash('sha256').update(bytes).digest('hex');
    const loaded = readWorkflowArtifactSelection(path, { ...identity, manifestSha256 });
    assert.equal(loaded.byBase.get('npm-audit').artifactId, '12');
    assert.throws(() => readWorkflowArtifactSelection(path, { ...identity, manifestSha256: '0'.repeat(64) }), /SHA-256/);
    assert.throws(() => readWorkflowArtifactSelection(path, identity), /SHA-256/);
    writeFileSync(path, `${JSON.stringify({ ...manifest, workflowHeadSha: 'f'.repeat(40) })}\n`);
    assert.throws(() => readWorkflowArtifactSelection(path, { ...identity, manifestSha256 }), /SHA-256/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('rejects a manifest that claims an unrelated or reordered merge commit parent relationship', () => {
  assert.throws(() => validateWorkflowArtifactSelection({
    ...manifest, workflowRun: { ...manifest.workflowRun, mergeCommitParents: [identity.pullRequest.headSha, identity.pullRequest.baseSha] },
  }, identity), /verified merge commit parents/);
  assert.throws(() => validateWorkflowArtifactSelection({
    ...manifest, workflowRun: { ...manifest.workflowRun, mergeCommitParents: ['d'.repeat(40), identity.pullRequest.headSha] },
  }, identity), /verified merge commit parents/);
});
