import assert from 'node:assert/strict';
import test from 'node:test';
import { effectiveArtifactName, validateWorkflowArtifactSelection } from './workflow-artifact-selection.mjs';
import { buildWorkflowArtifactName } from './workflow-artifact-name.mjs';

const identity = { repository: 'owner/repo', runId: '44', aggregationAttempt: '2', testedGitSha: 'a'.repeat(40) };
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
  downloadGroup: 'platform',
  download: true,
  producerOutput: false,
};
const manifest = {
  schemaVersion: 1,
  ...identity,
  workflowRun: { id: '44', repository: 'owner/repo', headSha: identity.testedGitSha },
  selectedArtifacts: [entry],
};

test('accepts a manifest entry from a prior successful attempt in the same run and SHA', () => {
  const selected = validateWorkflowArtifactSelection(manifest, identity);
  assert.equal(effectiveArtifactName(selected, 'npm-audit'), entry.artifactName);
});

test('rejects repository, run, SHA, duplicate and unsuccessful producer mismatches', () => {
  assert.throws(() => validateWorkflowArtifactSelection(manifest, { ...identity, repository: 'other/repo' }), /does not match/);
  assert.throws(() => validateWorkflowArtifactSelection(manifest, { ...identity, runId: '45' }), /does not match/);
  assert.throws(() => validateWorkflowArtifactSelection(manifest, { ...identity, testedGitSha: 'c'.repeat(40) }), /does not match/);
  assert.throws(() => validateWorkflowArtifactSelection({ ...manifest, selectedArtifacts: [entry, entry] }, identity), /invalid, ambiguous/);
  assert.throws(() => validateWorkflowArtifactSelection({ ...manifest, selectedArtifacts: [{ ...entry, producerConclusion: 'failure' }] }, identity), /invalid, ambiguous/);
});

test('rejects an artifact whose physical attempt or integrity metadata differs from the selection', () => {
  assert.throws(() => validateWorkflowArtifactSelection({ ...manifest, selectedArtifacts: [{ ...entry, producerAttempt: 2 }] }, identity), /invalid, ambiguous/);
  assert.throws(() => validateWorkflowArtifactSelection({ ...manifest, selectedArtifacts: [{ ...entry, archiveDigest: null }] }, identity), /invalid, ambiguous/);
});
