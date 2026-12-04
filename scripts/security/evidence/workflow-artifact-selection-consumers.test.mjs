import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { createArtifactSelectorDocument } from './create-workflow-artifact-selectors.mjs';
import { buildWorkflowArtifactName } from './workflow-artifact-name.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const kafkaValidator = join(root, 'validate-kafka-image-consumers.mjs');
const platformWriter = join(root, 'write-platform-security-evidence.mjs');
const repository = 'fixture/repo';
const repositoryId = '123';
const runId = '789';
const runAttempt = '1';
const testedGitSha = execFileSync('git', [
  '-c', `safe.directory=${process.cwd().replaceAll('\\', '/')}`, 'rev-parse', 'HEAD',
], { encoding: 'utf8' }).trim();

function identityEnvironment(directory) {
  const eventPath = join(directory, 'event.json');
  writeFileSync(eventPath, JSON.stringify({
    repository: { id: Number(repositoryId), full_name: repository },
    after: testedGitSha, ref: 'refs/heads/main', deleted: false,
  }));
  return {
    GITHUB_REPOSITORY: repository,
    GITHUB_REPOSITORY_ID: repositoryId,
    GITHUB_RUN_ID: runId,
    GITHUB_RUN_ATTEMPT: runAttempt,
    GITHUB_SHA: testedGitSha,
    GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'push',
    GITHUB_EVENT_PATH: eventPath,
    TESTED_GIT_SHA: testedGitSha,
  };
}

function selectionDocument(selectors) {
  const selectedArtifacts = selectors.map((selector, index) => {
    const producerAttempt = 1;
    return {
      artifactBase: selector.artifactBase,
      artifactName: buildWorkflowArtifactName(selector.artifactBase, { runId, runAttempt: producerAttempt, testedGitSha }),
      artifactId: String(1000 + index),
      archiveDigest: `sha256:${String(index % 10).repeat(64)}`,
      sizeInBytes: 1024 + index,
      producerJobId: selector.producerJobId,
      producerJobRunId: String(2000 + index),
      producerJobName: selector.producerJobName,
      producerAttempt,
      producerStatus: 'completed',
      producerConclusion: 'success',
      testedGitSha,
      workflowHeadSha: testedGitSha,
      eventName: 'push',
      repositoryId,
      runId,
      createdAt: '2026-12-04T10:02:00Z',
      downloadGroup: selector.downloadGroup,
      download: selector.download,
      producerOutput: selector.producerOutput,
    };
  });
  return {
    schemaVersion: 2,
    repository, repositoryId, runId, aggregationAttempt: 1,
    testedGitSha, workflowHeadSha: testedGitSha,
    eventName: 'push', workflowRef: 'refs/heads/main', pullRequest: null,
    workflowRun: {
      id: runId, runAttempt: 1, eventName: 'push', headSha: testedGitSha,
      repository, repositoryId, headRepository: repository, headRepositoryId: repositoryId,
      mergeCommitParents: null,
    },
    selectedArtifacts,
  };
}

function writeSelection(directory, selectors) {
  const selectionPath = join(directory, 'artifact-selection.json');
  writeFileSync(selectionPath, `${JSON.stringify(selectionDocument(selectors), null, 2)}\n`);
  return {
    selectionPath,
    manifestSha256: createHash('sha256').update(readFileSync(selectionPath)).digest('hex'),
    selectedArtifacts: selectionDocument(selectors).selectedArtifacts,
  };
}

test('Kafka consumer validator accepts the same-run v2 selection contract before rejecting absent downloaded proof files', () => {
  const directory = mkdtempSync(join(tmpdir(), 'fdp-selection-kafka-reader-'));
  try {
    const selectors = createArtifactSelectorDocument('kafka').selectors;
    const { selectionPath, manifestSha256, selectedArtifacts } = writeSelection(directory, selectors);
    const producer = selectedArtifacts.find((entry) => entry.artifactBase === 'kafka-test-image');
    const producerDirectory = join(directory, 'producer');
    const consumersDirectory = join(directory, 'consumers');
    const runtimeDirectory = join(directory, 'runtime');
    for (const path of [producerDirectory, consumersDirectory, runtimeDirectory]) mkdirSync(path);
    const summaryPath = join(directory, 'summary.json');
    const result = spawnSync(process.execPath, [
      kafkaValidator, producerDirectory, consumersDirectory, runtimeDirectory, summaryPath, selectionPath,
    ], {
      encoding: 'utf8',
      env: {
        ...process.env,
        ...identityEnvironment(directory),
        ARTIFACT_SELECTION_SHA256: manifestSha256,
        KAFKA_PRODUCER_ARTIFACT_ID: producer.artifactId,
        KAFKA_PRODUCER_ATTEMPT: String(producer.producerAttempt),
      },
    });
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stderr, /Effective Kafka artifact selection is invalid/);
    const summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
    assert.equal(summary.outcome, 'failure');
    assert.ok(summary.failures.some((failure) => /missing|unavailable/i.test(failure)));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('platform evidence writer accepts the same-run v2 selection and hash while retaining missing-artifact failures', () => {
  const directory = mkdtempSync(join(tmpdir(), 'fdp-selection-platform-reader-'));
  try {
    const selectors = createArtifactSelectorDocument('platform').selectors;
    const { selectionPath, manifestSha256, selectedArtifacts } = writeSelection(directory, selectors);
    const producer = selectedArtifacts.find((entry) => entry.artifactBase === 'kafka-test-image');
    const artifactDirectory = join(directory, 'artifacts');
    mkdirSync(artifactDirectory);
    const outputPath = join(directory, 'platform-security-evidence.json');
    const result = spawnSync(process.execPath, [platformWriter, artifactDirectory, outputPath, selectionPath], {
      encoding: 'utf8',
      env: {
        ...process.env,
        ...identityEnvironment(directory),
        ARTIFACT_SELECTION_SHA256: manifestSha256,
        PLATFORM_SECURITY_NEEDS_JSON: JSON.stringify(Object.fromEntries(
          SECURITY_POLICY.platformGate.requiredProducerJobs.map((job) => [job, { result: 'success' }]),
        )),
        KAFKA_PRODUCER_ARTIFACT_ID: producer.artifactId,
        KAFKA_PRODUCER_ATTEMPT: String(producer.producerAttempt),
        GITHUB_WORKFLOW: 'CI',
        GITHUB_STEP_SUMMARY: join(directory, 'step-summary.md'),
      },
    });
    assert.notEqual(result.status, 0);
    const evidence = JSON.parse(readFileSync(outputPath, 'utf8'));
    assert.equal(evidence.testedGitSha, testedGitSha);
    assert.equal(evidence.pullRequest.headSha, testedGitSha);
    assert.ok(evidence.failures.some((failure) => /missing|artifact/i.test(failure)));
    assert.doesNotMatch(evidence.failures.join('\n'), /Effective artifact selection is invalid/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
