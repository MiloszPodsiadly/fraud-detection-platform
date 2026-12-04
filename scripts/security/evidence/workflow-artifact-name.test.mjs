import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildWorkflowArtifactName,
  buildWorkflowArtifactSuffix,
  resolveTestedGitShaExpression,
} from './workflow-artifact-name.mjs';

const testedGitSha = '1'.repeat(40);

test('builds an artifact name bound to the run, attempt, and tested revision', () => {
  const identity = { runId: '46193392028', runAttempt: 2, testedGitSha };
  assert.equal(buildWorkflowArtifactSuffix(identity), '46193392028-2-' + testedGitSha);
  assert.equal(
    buildWorkflowArtifactName('backend-image-alert-service-security', identity),
    'backend-image-alert-service-security-46193392028-2-' + testedGitSha,
  );
});

test('rejects malformed artifact bases and incomplete run identity', () => {
  for (const base of ['../artifact', 'foreign artifact', 'backend-security-' + '$' + '{{ github.sha }}']) {
    assert.throws(() => buildWorkflowArtifactName(base, {
      runId: '46193392028',
      runAttempt: '1',
      testedGitSha,
    }));
  }
  assert.throws(() => buildWorkflowArtifactName('backend-image-alert-service-security', {
    runId: '46193392028',
    runAttempt: '0',
    testedGitSha,
  }));
});

test('resolves only the known tested SHA expression and rejects other expressions', () => {
  assert.equal(
    resolveTestedGitShaExpression('fdp-local/alert-service:' + '$' + '{{ github.sha }}', testedGitSha),
    'fdp-local/alert-service:' + testedGitSha,
  );
  assert.throws(() => resolveTestedGitShaExpression('fdp-local/alert-service:' + '$' + '{{ github.ref }}', testedGitSha),
    /unsupported or unresolved/);
});
