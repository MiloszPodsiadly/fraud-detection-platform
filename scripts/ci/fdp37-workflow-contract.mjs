const jobId = 'fdp37-production-image-chaos';
const buildId = 'build-fdp37-image';
const buildAction = 'docker/build-push-action@c3c9e263c25d99ce0380d002d59b67737d91b0dc';
const loaderAction = './.github/actions/use-hardened-buildkit';
const scanAction = './.github/actions/scan-built-image';

function readScalar(lines, indent, key) {
  const prefix = ' '.repeat(indent) + key + ': ';
  const matches = lines.filter((line) => line.startsWith(prefix));
  if (matches.length !== 1) return null;
  return matches[0].slice(prefix.length).replace(/\s+#.*$/, '').trim();
}

function readInputs(lines) {
  const start = lines.indexOf('        with:');
  if (start < 0 || lines.indexOf('        with:', start + 1) >= 0) return [];
  const end = lines.findIndex((line, index) => index > start && /^ {0,8}\S/.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

export function verifyFdp37BuildWorkflow(source) {
  const lines = source.split(/\r?\n/);
  const jobs = lines.indexOf('jobs:');
  const starts = lines.map((line, index) => (line === `  ${jobId}:` ? index : -1))
    .filter((index) => index > jobs);
  function require(condition, reason) {
    if (!condition) throw new Error(`FDP-37 production-image workflow: ${reason}.`);
  }
  require(jobs >= 0 && starts.length === 1, 'expected exactly one production job under jobs');
  const start = starts[0];
  const end = lines.findIndex((line, index) => index > start && /^ {0,2}\S/.test(line));
  const job = lines.slice(start + 1, end < 0 ? undefined : end);
  const stepsAt = job.indexOf('    steps:');
  require(stepsAt >= 0 && job.slice(0, stepsAt).includes('      - hardened-buildkit'), 'verified BuildKit producer must be a prerequisite');
  const steps = job.slice(stepsAt + 1).join('\n').split(/(?=^ {6}- )/m).map((step) => step.split('\n'));
  const builds = steps.filter((step) => readScalar(step, 8, 'id') === buildId);
  require(builds.length === 1, 'expected exactly one production Buildx step');
  const build = builds[0];
  const loader = steps.find((step) => readScalar(step, 8, 'uses') === loaderAction);
  require(loader && steps.indexOf(loader) < steps.indexOf(build), 'verified BuildKit must initialize before the production build');
  require(![...loader, ...build].some((line) => /^ {8}if:/.test(line)), 'BuildKit initialization and image build must run unconditionally within the job');
  const loadInputs = readInputs(loader);
  require(readScalar(loadInputs, 10, 'artifact-id') === '${{ needs.hardened-buildkit.outputs.artifact_id }}'
    && readScalar(loadInputs, 10, 'producer-attempt') === '${{ needs.hardened-buildkit.outputs.producer_attempt }}'
    && readScalar(loadInputs, 10, 'evidence-sha256') === '${{ needs.hardened-buildkit.outputs.evidence_sha256 }}',
  'BuildKit must come from the trusted producer outputs');
  require(readScalar(build, 8, 'uses') === buildAction, 'expected the pinned Docker Buildx action');
  const buildInputs = readInputs(build);
  require(readScalar(buildInputs, 10, 'file') === 'deployment/Dockerfile.backend', 'expected the backend production Dockerfile');
  require(readScalar(buildInputs, 10, 'builder') === '${{ env.BUILDX_BUILDER }}', 'wrong selected BuildKit');
  require(readScalar(buildInputs, 10, 'tags') === 'fdp37-alert-service:${{ github.sha }}', 'wrong production image tag');
  require(readScalar(buildInputs, 10, 'outputs') === 'type=oci,dest=fdp37-image.oci.tar'
    && readScalar(buildInputs, 10, 'push') === 'false', 'expected an OCI artifact without registry publication');
  const argsStart = buildInputs.indexOf('          build-args: |');
  const args = argsStart >= 0 ? buildInputs.slice(argsStart + 1).join('\n').match(/^(?: {12}[^\n]*\n?)+/)?.[0] : null;
  require(args?.split('\n').map((line) => line.trim()).filter(Boolean).join('\n') === 'MODULE_NAME=alert-service',
    'expected the alert-service build argument');
  const scan = steps.filter((step) => readScalar(step, 8, 'uses') === scanAction);
  require(scan.length === 1 && steps.indexOf(scan[0]) > steps.indexOf(build), 'expected the evidence scan after the production build');
  const scanInputs = readInputs(scan[0]);
  require(readScalar(scanInputs, 10, 'image-ref') === 'fdp37-alert-service:${{ github.sha }}'
    && readScalar(scanInputs, 10, 'oci-archive-path') === 'fdp37-image.oci.tar'
    && readScalar(scanInputs, 10, 'build-digest') === '${{ steps.build-fdp37-image.outputs.digest }}'
    && readScalar(scanInputs, 10, 'build-metadata') === '${{ steps.build-fdp37-image.outputs.metadata }}',
  'production evidence must use the exact exported image with its Buildx digest and metadata');
}
