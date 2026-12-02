#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeDockerImageInspect } from '../evidence/image-identity.mjs';
import { sha256File } from '../evidence/image-evidence-integrity.mjs';
import { verifyBuildxImageMetadata } from '../evidence/verify-buildx-image-metadata.mjs';
import { buildWorkflowArtifactSuffix } from '../evidence/workflow-artifact-name.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const dockerfile = 'deployment/Dockerfile.buildkit';
const lockBytes = readFileSync(new URL('./buildkit-sources.lock.json', import.meta.url));
export const buildkitLock = JSON.parse(lockBytes);
export const sourceLockSha256 = createHash('sha256').update(lockBytes).digest('hex');
export const buildkitImageRef = `fdp-local/buildkit:${buildkitLock.buildkit.version}`;

const docker = (...args) => execFileSync('docker', args, { cwd: root, encoding: 'utf8' }).trim();
const platformFormat = '{{.Server.Os}}/{{.Server.Arch}}';
const evidenceFile = 'producer-evidence.json';
const recipePath = resolve(root, dockerfile);

export function verifyBuildkitArtifact(directory) {
  const ociArchivePath = resolve(directory, 'image.oci.tar');
  const metadataJson = readFileSync(resolve(directory, 'buildx-metadata.json'), 'utf8');
  const metadata = JSON.parse(metadataJson);
  const imageInspect = docker('image', 'inspect', buildkitImageRef);
  const [image] = JSON.parse(imageInspect);
  if (image.Config?.Labels?.['org.fdp.buildkit.source-lock.sha256'] !== sourceLockSha256) {
    throw new Error('The loaded BuildKit image does not match the repository source lock.');
  }
  if (image.Config?.User !== '1000:1000') {
    throw new Error('The loaded BuildKit image does not use the reviewed rootless user.');
  }
  const buildIdentity = verifyBuildxImageMetadata({
    metadataJson,
    actionDigest: metadata['containerimage.digest'],
    imageInspectJson: sanitizeDockerImageInspect(imageInspect, buildkitLock.platform),
    expectedPlatform: buildkitLock.platform,
    expectedRef: buildkitImageRef,
    ociArchivePath,
  });
  return {
    schemaVersion: 1,
    imageRef: buildkitImageRef,
    imagePlatform: buildkitLock.platform,
    imageIdDigest: image.Id,
    buildxManifestDigest: buildIdentity.manifestDigest,
    buildxConfigDigest: buildIdentity.configDigest,
    archiveSha256: buildIdentity.archiveSha256,
    sourceLockSha256,
    dockerfileSha256: sha256File(recipePath),
  };
}

function buildArguments() {
  const { buildkit, cni, go, goArchive, apk, rootlesskit, runc } = buildkitLock;
  const args = {
    SOURCE_LOCK_SHA256: sourceLockSha256,
    GO_URL: go.archive,
    GO_SHA256: go.sha256,
    GO_VERSION: go.version,
    CNI_REPOSITORY: cni.repository,
    CNI_TAG: cni.tag,
    CNI_REVISION: cni.revision,
    BUILDKIT_REPOSITORY: buildkit.repository,
    BUILDKIT_TAG: buildkit.tag,
    BUILDKIT_REVISION: buildkit.revision,
    BUILDKIT_VERSION: buildkit.version,
    BUILDKIT_TAGS: buildkit.tags,
    GO_ARCHIVE_MODULE: goArchive.module,
    GO_ARCHIVE_FROM: goArchive.fromVersion,
    GO_ARCHIVE_VERSION: goArchive.version,
    GO_ARCHIVE_SUM: goArchive.sum,
    GO_ARCHIVE_MOD_SUM: goArchive.goModSum,
    RUNC_REPOSITORY: runc.repository,
    RUNC_TAG: runc.tag,
    RUNC_REVISION: runc.revision,
    RUNC_X_NET: runc.goNetVersion,
    RUNC_TAGS: runc.tags,
    RUNC_COMPILER_PACKAGES: Object.entries(runc.compilerPackages).map(([name, version]) => `${name}=${version}`).join(' '),
    ROOTLESSKIT_REPOSITORY: rootlesskit.repository,
    ROOTLESSKIT_TAG: rootlesskit.tag,
    ROOTLESSKIT_REVISION: rootlesskit.revision,
    ROOTLESSKIT_GO_NET_VERSION: rootlesskit.goNet.version,
    ROOTLESSKIT_GO_NET_SUM: rootlesskit.goNet.sum,
    ROOTLESSKIT_GO_NET_MOD_SUM: rootlesskit.goNet.goModSum,
    ROOTLESSKIT_APK_REPOSITORY: rootlesskit.apkRepository,
    ROOTLESSKIT_APK_PACKAGES: Object.entries(rootlesskit.apkPackages).map(([name, version]) => `${name}=${version}`).join(' '),
    APK_REPOSITORY: `${apk.repository}/${apk.architecture}`,
  };
  for (const [name, { version, sha256 }] of Object.entries(apk.packages)) {
    const key = name.toUpperCase().replaceAll('-', '_');
    args[`${key}_VERSION`] = version;
    args[`${key}_SHA256`] = sha256;
  }
  return Object.entries(args).flatMap(([key, value]) => ['--build-arg', `${key}=${value}`]);
}

export function buildHardenedBuildkit(directory, bootstrapBuilder) {
  if (docker('version', '--format', platformFormat) !== buildkitLock.platform) {
    throw new Error(`The hardened BuildKit recipe requires a ${buildkitLock.platform} Docker engine.`);
  }
  const output = resolve(directory);
  const recipeSha256 = sha256File(recipePath);
  const recipe = readFileSync(recipePath, 'utf8').split(/\r?\n/);
  if (!recipe.includes(`FROM ${buildkitLock.baseImage} AS upstream`)
    || !recipe.includes(`FROM ${buildkitLock.runtimeImage} AS rootless-runtime`)) {
    throw new Error('The Dockerfile must use the source-locked bootstrap and rootless runtime images.');
  }
  mkdirSync(output, { recursive: true });
  const archive = resolve(output, 'image.oci.tar');
  const bootstrap = bootstrapBuilder || docker('context', 'show');
  const description = docker('buildx', 'inspect', bootstrap);
  if (!bootstrapBuilder && !/^Driver:\s+docker\s*$/m.test(description)) {
    throw new Error('The current Docker context does not provide an independent bootstrap builder.');
  }
  writeFileSync(resolve(output, 'bootstrap-builder.txt'), `${description}\n`);
  execFileSync('docker', [
    'buildx', 'build', '--builder', bootstrap, '--platform', buildkitLock.platform, '--progress', 'plain',
    '--provenance=false', '--metadata-file', resolve(output, 'buildx-metadata.json'),
    '--output', `type=oci,dest=${archive}`, '--file', dockerfile, '--tag', buildkitImageRef,
    ...buildArguments(), 'scripts/security/toolchain',
  ], { cwd: root, stdio: ['ignore', 2, 2] });
  docker('image', 'load', '--input', archive);
  const identity = verifyBuildkitArtifact(output);
  if (identity.dockerfileSha256 !== recipeSha256) {
    throw new Error('The BuildKit recipe changed while building the image.');
  }
  const provenance = docker('run', '--rm', '--network', 'none', '--entrypoint', '/bin/cat',
    identity.imageIdDigest, '/usr/share/fdp-buildkit/binary-provenance.txt');
  writeFileSync(resolve(output, 'binary-provenance.txt'), `${provenance}\n`);
  writeFileSync(resolve(output, 'buildx-digest.txt'), `${identity.buildxManifestDigest}\n`);
  writeFileSync(resolve(output, evidenceFile), `${JSON.stringify(identity, null, 2)}\n`);
  return identity;
}

function loadArtifact(directory, trust) {
  const evidencePath = resolve(directory, evidenceFile);
  if (trust && sha256File(evidencePath) !== trust.evidenceSha256) {
    throw new Error('The downloaded BuildKit producer evidence SHA-256 does not match the workflow output.');
  }
  const evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
  if (trust && buildWorkflowArtifactSuffix(evidence.workflow) !== buildWorkflowArtifactSuffix(trust)) {
    throw new Error('The BuildKit artifact belongs to a different workflow run, attempt or Git SHA.');
  }
  if (evidence.sourceLockSha256 !== sourceLockSha256 || evidence.dockerfileSha256 !== sha256File(recipePath)) {
    throw new Error('The BuildKit artifact does not match the current source lock and Dockerfile.');
  }
  if (![evidence.buildxManifestDigest, evidence.buildxConfigDigest].includes(evidence.imageIdDigest)) {
    throw new Error('The BuildKit producer recorded an unbound Docker Engine image ID.');
  }
  const archive = resolve(directory, 'image.oci.tar');
  if (sha256File(archive) !== evidence.archiveSha256) {
    throw new Error('The BuildKit archive SHA-256 does not match its producer evidence.');
  }
  let present = false;
  try {
    docker('image', 'inspect', '--format', '{{.Id}}', buildkitImageRef);
    present = true;
  } catch (error) {
    if (!/No such image|not found/i.test(error.stderr ?? '')) throw error;
  }
  if (!present) docker('image', 'load', '--input', archive);
  const actual = verifyBuildkitArtifact(directory);
  for (const [key, value] of Object.entries(actual)) {
    if (key !== 'imageIdDigest' && evidence[key] !== value) {
      throw new Error(`The loaded BuildKit image does not match producer evidence field ${key}.`);
    }
  }
  // The verifier accepts both the manifest descriptor and classic Engine config ID.
  return actual;
}

function prepareLocalArtifact() {
  const parent = resolve(root, 'target/hardened-buildkit');
  mkdirSync(parent, { recursive: true });
  const directory = resolve(parent, `${sourceLockSha256}-${sha256File(recipePath)}`);
  if (existsSync(resolve(directory, evidenceFile))) return loadArtifact(directory);
  const staging = mkdtempSync(`${directory}.building-`);
  buildHardenedBuildkit(staging);
  try {
    renameSync(staging, directory);
  } catch (error) {
    if (!existsSync(resolve(directory, evidenceFile))) throw error;
  }
  return loadArtifact(directory);
}

function sealWorkflowArtifact(directory) {
  const workflow = {
    runId: process.env.GITHUB_RUN_ID,
    runAttempt: process.env.GITHUB_RUN_ATTEMPT,
    testedGitSha: process.env.FDP_BUILDKIT_TESTED_SHA,
  };
  buildWorkflowArtifactSuffix(workflow);
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  if (head !== workflow.testedGitSha) throw new Error('The BuildKit producer tested a different Git revision.');
  const evidencePath = resolve(directory, evidenceFile);
  const identity = loadArtifact(directory);
  writeFileSync(evidencePath, `${JSON.stringify({ ...identity, workflow }, null, 2)}\n`);
  appendFileSync(process.env.GITHUB_OUTPUT, [
    `evidence_sha256=${sha256File(evidencePath)}`,
    `image_ref=${identity.imageRef}`,
    `manifest_digest=${identity.buildxManifestDigest}`,
    '',
  ].join('\n'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, directory, bootstrapBuilder] = process.argv.slice(2);
  if (command === 'build' && directory) {
    const identity = buildHardenedBuildkit(directory, bootstrapBuilder);
    console.log(JSON.stringify(identity));
  } else if (command === 'seal' && directory) {
    sealWorkflowArtifact(directory);
  } else if (command === 'select') {
    const trust = directory && {
      runId: process.env.GITHUB_RUN_ID,
      runAttempt: process.env.FDP_BUILDKIT_PRODUCER_ATTEMPT,
      testedGitSha: process.env.FDP_BUILDKIT_TESTED_SHA,
      evidenceSha256: process.env.FDP_BUILDKIT_EVIDENCE_SHA256,
    };
    const selected = directory ? loadArtifact(directory, trust) : prepareLocalArtifact();
    console.log([selected.buildxManifestDigest, selected.buildxConfigDigest, selected.imageIdDigest, selected.imageRef].join(' '));
  } else {
    throw new Error('Usage: build-hardened-buildkit.mjs build OUTPUT_DIRECTORY [BOOTSTRAP_BUILDER] | seal ARTIFACT_DIRECTORY | select [ARTIFACT_DIRECTORY]');
  }
}
