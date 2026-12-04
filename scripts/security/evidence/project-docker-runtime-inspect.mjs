import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const containerIdPattern = /^[a-f0-9]{64}$/;
const digestPattern = /^sha256:[a-f0-9]{64}$/;
const healthStatuses = new Set(['healthy', 'unhealthy', 'starting']);

export function projectDockerRuntimeInspect(serialized, { expectedService, expectedProject }) {
  if (typeof expectedService !== 'string' || expectedService.length === 0
    || typeof expectedProject !== 'string' || expectedProject.length === 0) {
    throw new Error('Expected Docker Compose service and project identities are required.');
  }
  let inspected;
  try {
    inspected = JSON.parse(serialized);
  } catch {
    throw new Error('Docker inspect input is not valid JSON.');
  }
  if (!Array.isArray(inspected) || inspected.length !== 1) {
    throw new Error('Docker inspect must return exactly one container.');
  }

  const [container] = inspected;
  const labels = container?.Config?.Labels;
  const state = container?.State;
  const healthObject = state && Object.hasOwn(state, 'Health') ? state.Health : null;
  let health = null;
  if (healthObject !== null && healthObject !== undefined) {
    if (!healthObject || typeof healthObject !== 'object' || Array.isArray(healthObject)
      || !healthStatuses.has(healthObject.Status)) {
      throw new Error('Docker inspect contains malformed container health state.');
    }
    health = healthObject.Status;
  }

  if (!container || typeof container !== 'object' || Array.isArray(container)
    || !containerIdPattern.test(container.Id ?? '')
    || !digestPattern.test(container.Image ?? '')
    || typeof container.Config?.Image !== 'string' || container.Config.Image.length === 0
    || !labels || typeof labels !== 'object' || Array.isArray(labels)
    || labels['com.docker.compose.service'] !== expectedService
    || labels['com.docker.compose.project'] !== expectedProject
    || !state || typeof state !== 'object' || Array.isArray(state)
    || typeof state.Status !== 'string' || state.Status.length === 0
    || !Number.isSafeInteger(state.ExitCode) || state.ExitCode < 0
    || typeof state.Running !== 'boolean') {
    throw new Error('Docker inspect contains malformed or unexpected container identity or state.');
  }

  return {
    id: container.Id,
    imageId: container.Image,
    configuredImageRef: container.Config.Image,
    service: labels['com.docker.compose.service'],
    project: labels['com.docker.compose.project'],
    state: {
      status: state.Status,
      exitCode: state.ExitCode,
      running: state.Running,
      health,
    },
  };
}

function main(args) {
  if (args.length !== 2 || !args[0] || !args[1]) {
    throw new Error('Usage: project-docker-runtime-inspect.mjs <expected-service> <expected-project>');
  }
  const [expectedService, expectedProject] = args;
  const projection = projectDockerRuntimeInspect(readFileSync(0, 'utf8'), { expectedService, expectedProject });
  process.stdout.write(`${JSON.stringify(projection)}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
