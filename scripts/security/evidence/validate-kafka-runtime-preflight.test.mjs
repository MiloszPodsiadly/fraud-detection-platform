import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { imageEntry } from '../config/image-inventory.mjs';
import { validateKafkaRuntimePreflight } from './validate-kafka-runtime-preflight.mjs';

const project = 'fdp86-dev-12345-2-local';
function environment(overrides = {}) {
  return {
    KAFKA_PRELOADED_IMAGE: 'true',
    KAFKA_RUNTIME_EXPECTED_PROJECT: project,
    KAFKA_VERIFIED_IMAGE_ID: `sha256:${'1'.repeat(64)}`,
    KAFKA_VERIFIED_MANIFEST_DIGEST: `sha256:${'2'.repeat(64)}`,
    KAFKA_VERIFIED_CONFIG_DIGEST: `sha256:${'3'.repeat(64)}`,
    KAFKA_VERIFIED_ARCHIVE_SHA256: '4'.repeat(64),
    KAFKA_VERIFIED_IMAGE_REF: imageEntry('infrastructure', 'apache-kafka-runtime').imageRef,
    KAFKA_VERIFIED_IMAGE_PLATFORM: SECURITY_POLICY.platforms.image,
    KAFKA_VERIFIED_IMAGE_ID_KIND: 'config-digest',
    KAFKA_VERIFIED_PRODUCER_ARTIFACT_ID: '987654321',
    KAFKA_VERIFIED_PRODUCER_ATTEMPT: '2',
    GITHUB_SHA: 'a'.repeat(40),
    GITHUB_RUN_ID: '12345',
    GITHUB_RUN_ATTEMPT: '2',
    ...overrides,
  };
}

test('accepts the verified producer identity and the requested Compose project before startup', () => {
  const result = validateKafkaRuntimePreflight(environment(), project);
  assert.equal(result.mode, 'preloaded-image');
  assert.equal(result.requestedProject, project);
  assert.equal(result.producerArtifactId, '987654321');
  const partialRerun = validateKafkaRuntimePreflight(
    environment({ KAFKA_VERIFIED_PRODUCER_ATTEMPT: '1' }),
    project,
  );
  assert.equal(partialRerun.producerAttempt, '1');
});

test('rejects missing or wrong Compose project and incomplete or future producer identity', () => {
  assert.throws(() => validateKafkaRuntimePreflight(environment({ KAFKA_RUNTIME_EXPECTED_PROJECT: '' }), project), /KAFKA_RUNTIME_EXPECTED_PROJECT/);
  assert.throws(() => validateKafkaRuntimePreflight(environment({ KAFKA_RUNTIME_EXPECTED_PROJECT: 'other-project' }), project), /KAFKA_RUNTIME_EXPECTED_PROJECT/);
  assert.throws(() => validateKafkaRuntimePreflight(environment({ KAFKA_VERIFIED_IMAGE_ID: '' }), project), /KAFKA_VERIFIED_IMAGE_ID/);
  assert.throws(() => validateKafkaRuntimePreflight(environment({ KAFKA_VERIFIED_PRODUCER_ATTEMPT: '0' }), project), /KAFKA_VERIFIED_PRODUCER_ATTEMPT/);
  assert.throws(() => validateKafkaRuntimePreflight(environment({ KAFKA_VERIFIED_PRODUCER_ATTEMPT: '3' }), project), /KAFKA_VERIFIED_PRODUCER_ATTEMPT/);
});

test('keeps non-preloaded local Compose mode independent of CI producer evidence', () => {
  assert.deepEqual(validateKafkaRuntimePreflight({ KAFKA_PRELOADED_IMAGE: 'false' }, project), {
    mode: 'local-build', requestedProject: project,
  });
  assert.deepEqual(validateKafkaRuntimePreflight({}, project), {
    mode: 'local-build', requestedProject: project,
  });
});

test('requires a verified preloaded image when the workflow contract says CI must use it', () => {
  assert.throws(
    () => validateKafkaRuntimePreflight({ FDP_REQUIRE_PRELOADED_KAFKA: 'true' }, project),
    /KAFKA_PRELOADED_IMAGE/,
  );
  assert.throws(
    () => validateKafkaRuntimePreflight({ FDP_REQUIRE_PRELOADED_KAFKA: 'true', KAFKA_PRELOADED_IMAGE: 'false' }, project),
    /KAFKA_PRELOADED_IMAGE/,
  );
  assert.throws(
    () => validateKafkaRuntimePreflight({ KAFKA_PRELOADED_IMAGE: 'maybe' }, project),
    /exactly true or false/,
  );
  assert.equal(validateKafkaRuntimePreflight(environment({ FDP_REQUIRE_PRELOADED_KAFKA: 'true' }), project).mode, 'preloaded-image');
});

test('rejects malformed CI preloaded-image requirement flags instead of falling back to local build mode', () => {
  for (const value of ['yes', 'TRUE', '1', '']) {
    assert.throws(
      () => validateKafkaRuntimePreflight({ FDP_REQUIRE_PRELOADED_KAFKA: value }, 'fdp-ci'),
      /FDP_REQUIRE_PRELOADED_KAFKA must be exactly true or false/i,
    );
  }
});

test('runtime smoke binds the generated project at preflight and evidence boundaries before starting services', () => {
  const script = readFileSync(new URL('../../ci/compose-runtime-smoke.sh', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const workflow = readFileSync(new URL('../../../.github/workflows/docker-compose-ci.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const composeProject = script.indexOf('project="fdp86-${variant}-${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}-${COMPOSE_SMOKE_ID:-$$}"');
  const preflight = script.indexOf('KAFKA_RUNTIME_EXPECTED_PROJECT="$project" node scripts/security/run-security-gate.mjs kafka-runtime-preflight "$project"');
  const localStartup = script.indexOf('up --build -d "${services[@]}"');
  const preloadedStartup = script.indexOf('up --no-build -d "${services[@]}"');
  const evidence = script.indexOf('node scripts/security/run-security-gate.mjs kafka-runtime-evidence');
  const evidenceProjectBinding = script.lastIndexOf('KAFKA_RUNTIME_EXPECTED_PROJECT="$project"', evidence);
  assert.ok(composeProject >= 0 && preflight > composeProject);
  assert.equal((script.match(/^KAFKA_RUNTIME_EXPECTED_PROJECT="\$project" node scripts\/security\/run-security-gate\.mjs kafka-runtime-preflight "\$project"$/gm) ?? []).length, 1);
  assert.ok(localStartup < 0 || preflight < localStartup);
  assert.ok(preloadedStartup < 0 || preflight < preloadedStartup);
  assert.ok(evidence > preflight && evidenceProjectBinding >= 0 && evidence - evidenceProjectBinding < 100);
  assert.equal((workflow.match(/FDP_REQUIRE_PRELOADED_KAFKA: "true"/g) ?? []).length, 3);
});
