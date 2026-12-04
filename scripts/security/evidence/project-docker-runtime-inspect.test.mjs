import assert from 'node:assert/strict';
import test from 'node:test';
import { projectDockerRuntimeInspect } from './project-docker-runtime-inspect.mjs';

const expectedProject = 'compose-smoke-42';
const makeContainer = ({ service = 'kafka', state = {}, extraConfig = {} } = {}) => ({
  Id: 'a'.repeat(64),
  Image: `sha256:${'b'.repeat(64)}`,
  Config: {
    Image: 'fdp-local/kafka:4.4.0-temurin-25.0.5.1_2-r4',
    Labels: {
      'com.docker.compose.service': service,
      'com.docker.compose.project': expectedProject,
    },
    Env: ['KAFKA_PASSWORD=must-not-leak'],
    ...extraConfig,
  },
  State: { Status: 'running', ExitCode: 0, Running: true, ...state },
});

test('projects only sanitized identity and state from one raw Docker inspect result', () => {
  const projection = projectDockerRuntimeInspect(JSON.stringify([makeContainer()]), {
    expectedService: 'kafka',
    expectedProject,
  });

  assert.deepEqual(projection, {
    id: 'a'.repeat(64),
    imageId: `sha256:${'b'.repeat(64)}`,
    configuredImageRef: 'fdp-local/kafka:4.4.0-temurin-25.0.5.1_2-r4',
    service: 'kafka',
    project: expectedProject,
    state: { status: 'running', exitCode: 0, running: true, health: null },
  });
  assert.equal(JSON.stringify(projection).includes('must-not-leak'), false);
});

test('accepts an initializer with absent or null health', () => {
  for (const state of [
    { Status: 'exited', ExitCode: 0, Running: false },
    { Status: 'exited', ExitCode: 0, Running: false, Health: null },
  ]) {
    const projection = projectDockerRuntimeInspect(JSON.stringify([makeContainer({ service: 'kafka-topics-init', state })]), {
      expectedService: 'kafka-topics-init',
      expectedProject,
    });
    assert.equal(projection.state.health, null);
  }
});

test('projects broker health status and preserves failure states for the evidence gate to reject', () => {
  for (const health of ['healthy', 'unhealthy', 'starting']) {
    const projection = projectDockerRuntimeInspect(JSON.stringify([makeContainer({ state: { Health: { Status: health } } })]), {
      expectedService: 'kafka',
      expectedProject,
    });
    assert.equal(projection.state.health, health);
  }
});

test('rejects malformed, missing, duplicate, or wrong-project inspect identities', () => {
  const options = { expectedService: 'kafka', expectedProject };
  assert.throws(() => projectDockerRuntimeInspect(JSON.stringify([makeContainer()]), {}), /Expected Docker Compose service and project identities/);
  assert.throws(() => projectDockerRuntimeInspect('{bad', options), /not valid JSON/);
  assert.throws(() => projectDockerRuntimeInspect('[]', options), /exactly one container/);
  assert.throws(() => projectDockerRuntimeInspect(JSON.stringify([makeContainer(), makeContainer()]), options), /exactly one container/);
  assert.throws(() => projectDockerRuntimeInspect(JSON.stringify([makeContainer({ extraConfig: { Labels: {} } })]), options), /malformed or unexpected/);
  assert.throws(() => projectDockerRuntimeInspect(JSON.stringify([makeContainer({ extraConfig: { Labels: {
    'com.docker.compose.service': 'kafka',
    'com.docker.compose.project': 'another-project',
  } } })]), options), /malformed or unexpected/);
});

test('rejects malformed health and state field types', () => {
  const options = { expectedService: 'kafka', expectedProject };
  assert.throws(() => projectDockerRuntimeInspect(JSON.stringify([makeContainer({ state: { Health: {} } })]), options), /malformed container health/);
  assert.throws(() => projectDockerRuntimeInspect(JSON.stringify([makeContainer({ state: { Running: 'true' } })]), options), /malformed or unexpected/);
});
