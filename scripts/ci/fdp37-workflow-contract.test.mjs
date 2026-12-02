import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { verifyFdp37BuildWorkflow } from './fdp37-workflow-contract.mjs';

const source = readFileSync('.github/workflows/ci.yml', 'utf8').replaceAll('\r\n', '\n');
const start = source.indexOf('\n  fdp37-production-image-chaos:\n');
const next = source.indexOf('\n  regulated-mutation-regression:\n', start);
const job = source.slice(start, next);
const replaceJob = (replacement) => source.slice(0, start) + replacement + source.slice(next);

test('FDP-37 production image verifies the actual Buildx build and metadata steps', () => {
  assert.doesNotThrow(() => verifyFdp37BuildWorkflow(source));
});

for (const [description, before, after, diagnostic] of [
  ['wrong Dockerfile', 'file: deployment/Dockerfile.backend', 'file: deployment/Dockerfile.frontend', /production Dockerfile/],
  ['fixture Dockerfile', 'file: deployment/Dockerfile.backend', 'file: deployment/Dockerfile.alert-service-fdp38-fixture', /production Dockerfile/],
  ['missing module', 'MODULE_NAME=alert-service', 'UNRELATED=alert-service', /build argument/],
  ['wrong tag', 'tags: fdp37-alert-service:', 'tags: fdp38-fixture:', /production image tag/],
  ['wrong job', '  fdp37-production-image-chaos:', '  other-production-image:', /production job/],
  ['missing metadata', '          build-metadata: ${{ steps.build-fdp37-image.outputs.metadata }}', '', /digest and metadata/],
  ['wrong builder', 'builder: ${{ env.BUILDX_BUILDER }}', 'builder: default', /selected BuildKit/],
]) {
  test(`FDP-37 production image rejects ${description}`, () => {
    assert.ok(job.includes(before));
    assert.throws(() => verifyFdp37BuildWorkflow(replaceJob(job.replace(before, after))), diagnostic);
  });
}

test('FDP-37 production image ignores misleading text in a different step', () => {
  const replacement = job.replace('          file: deployment/Dockerfile.backend',
    '          file: deployment/Dockerfile.frontend\n      - name: Misleading step\n        run: |\n          echo "file: deployment/Dockerfile.backend"');
  assert.throws(() => verifyFdp37BuildWorkflow(replaceJob(replacement)), /production Dockerfile/);
});
