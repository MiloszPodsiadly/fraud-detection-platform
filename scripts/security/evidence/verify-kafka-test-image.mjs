#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { IMAGE_SECURITY_INVENTORY, imageEntry } from '../config/image-inventory.mjs';
import { sanitizeDockerImageInspect } from './image-identity.mjs';
import { verifyBuildxImageMetadata } from './verify-buildx-image-metadata.mjs';

const KAFKA_RECIPE = IMAGE_SECURITY_INVENTORY.recipes.kafka;
const KAFKA_JAVA_IMAGE = KAFKA_RECIPE.javaBaseImage;
const KAFKA_JAVA_VERSION = KAFKA_RECIPE.javaVersion;
export const KAFKA_TEST_IMAGE = imageEntry('infrastructure', 'apache-kafka-runtime')?.imageRef;
const IMAGE_PLATFORM = SECURITY_POLICY.platforms.image;
const KAFKA_ARCHIVE_SHA512 = KAFKA_RECIPE.distributionSha512;
const EXPECTED_RECIPE_INPUTS = [
  `FROM ${KAFKA_RECIPE.dockerAssetsImage} AS kafka-docker-assets`,
  `FROM ${KAFKA_JAVA_IMAGE} AS temurin-kafka-runtime`,
  'FROM temurin-kafka-runtime AS kafka-artifact',
  'FROM temurin-kafka-runtime AS runtime',
  KAFKA_RECIPE.distributionUrl,
  KAFKA_ARCHIVE_SHA512,
  ...KAFKA_RECIPE.compressionJars.flatMap((jar) => [`${jar.name}-${jar.version}.jar`, jar.sha256]),
];

export function validateKafkaTestImageIdentity({
  imageRef,
  buildDigest,
  buildMetadataJson,
  ociArchivePath,
  image,
  dockerfileText,
}) {
  if (imageRef !== KAFKA_TEST_IMAGE) {
    throw new Error(`Unexpected Kafka test image reference: ${imageRef || '<missing>'}`);
  }
  const buildIdentity = verifyLoadedImageIdentity(buildMetadataJson, buildDigest, image, ociArchivePath, imageRef);
  if (!Array.isArray(image?.RepoTags) || !image.RepoTags.includes(KAFKA_TEST_IMAGE)) {
    throw new Error('The expected Kafka image tag does not resolve to the inspected Docker image.');
  }
  if (`${image.Os}/${image.Architecture}` !== IMAGE_PLATFORM) {
    throw new Error(`Kafka test image platform must be ${IMAGE_PLATFORM}; got ${image.Os}/${image.Architecture}.`);
  }
  if (image.Config?.User !== 'appuser'
    || JSON.stringify(image.Config?.Entrypoint) !== JSON.stringify(['/__cacert_entrypoint.sh'])
    || JSON.stringify(image.Config?.Cmd) !== JSON.stringify(['/etc/kafka/docker/run'])) {
    throw new Error('Kafka test image must retain its reviewed non-root user and upstream launch flow.');
  }

  const labels = image.Config?.Labels ?? {};
  const expectedLabels = {
    'org.opencontainers.image.version': KAFKA_RECIPE.version,
    'org.opencontainers.image.base.name': KAFKA_JAVA_IMAGE?.split('@')[0],
    'org.opencontainers.image.base.digest': `sha256:${KAFKA_JAVA_IMAGE?.split('@sha256:')[1]}`,
    'io.fdp.kafka.distribution.sha512': KAFKA_ARCHIVE_SHA512,
    'io.fdp.java.version': KAFKA_JAVA_VERSION,
  };
  for (const [key, expected] of Object.entries(expectedLabels)) {
    if (labels[key] !== expected) {
      throw new Error(`Kafka image label ${key} does not match the reviewed input.`);
    }
  }

  const missingRecipeInputs = EXPECTED_RECIPE_INPUTS.filter((input) => !dockerfileText.includes(input));
  if (missingRecipeInputs.length > 0) {
    throw new Error(`Kafka Dockerfile is missing reviewed build inputs: ${missingRecipeInputs.join(', ')}`);
  }

  return {
    imageRef,
    imagePlatform: `${image.Os}/${image.Architecture}`,
    imageIdDigest: image.Id,
    dockerImageIdKind: buildIdentity.dockerImageIdKind,
    buildxManifestDigest: buildIdentity.manifestDigest,
    buildxConfigDigest: buildIdentity.configDigest,
    buildxMediaType: buildIdentity.mediaType,
    buildxOciArchiveSha256: buildIdentity.archiveSha256,
    buildxOciIdentity: buildIdentity.ociIdentityEvidence,
    buildxMetadataSha256: createHash('sha256').update(buildMetadataJson).digest('hex'),
    dockerfileSha256: createHash('sha256').update(dockerfileText).digest('hex'),
    kafkaVersion: KAFKA_RECIPE.version,
    javaVersion: KAFKA_JAVA_VERSION,
    kafkaArchiveSha512: KAFKA_ARCHIVE_SHA512,
    compressionJars: Object.fromEntries(KAFKA_RECIPE.compressionJars.map((jar) => [
      jar.name,
      { version: jar.version, sha256: jar.sha256 },
    ])),
    dockerUser: image.Config.User,
  };
}

export function validateKafkaTestImageRuntime({ identity, javaVersionOutput, kafkaVersionOutput, compressionJarOutput }) {
  if (!identity || !identity.imageIdDigest) throw new Error('Kafka runtime probes require a verified immutable image ID.');
  if (!javaVersionOutput.includes(`java.version = ${KAFKA_JAVA_VERSION.split('+')[0]}`)
    || !new RegExp(`^\\s*java\\.runtime\\.version = ${escapeRegExp(KAFKA_JAVA_VERSION)}(?:-LTS)?\\s*$`, 'm').test(javaVersionOutput)
    || !javaVersionOutput.includes('java.vendor = Eclipse Adoptium')) {
    throw new Error(`The loaded Kafka image does not run the pinned patched Temurin ${KAFKA_JAVA_VERSION} runtime.`);
  }
  if (!kafkaVersionOutput.includes(KAFKA_RECIPE.version)) {
    throw new Error(`The loaded Kafka image does not execute Kafka ${KAFKA_RECIPE.version}.`);
  }
  if (KAFKA_RECIPE.compressionJars.some((jar) => !compressionJarOutput.includes(
    `${jar.sha256}  /opt/kafka/libs/${jar.name}-${jar.version}.jar`))
    || KAFKA_RECIPE.compressionJars.some((jar) => compressionJarOutput.includes(jar.replaced))) {
    throw new Error('The loaded Kafka image compression jars do not match their reviewed versions and SHA-256 values.');
  }
  return identity;
}

export function validateKafkaTestImageEvidence(evidence) {
  const identity = validateKafkaTestImageIdentity(evidence);
  return validateKafkaTestImageRuntime({
    identity,
    javaVersionOutput: evidence.javaVersionOutput,
    kafkaVersionOutput: evidence.kafkaVersionOutput,
    compressionJarOutput: evidence.compressionJarOutput,
  });
}

export function runKafkaImageVerification({
  imageRef,
  buildDigest,
  buildMetadataJson,
  ociArchivePath,
  dockerfileText,
  execute = capture,
}) {
  const inspected = JSON.parse(execute('docker', ['image', 'inspect', imageRef]));
  if (!Array.isArray(inspected) || inspected.length !== 1) {
    throw new Error('Docker inspect did not return exactly one Kafka image.');
  }
  const identity = validateKafkaTestImageIdentity({
    imageRef,
    buildDigest,
    buildMetadataJson,
    ociArchivePath,
    image: inspected[0],
    dockerfileText,
  });
  const immutableImage = identity.imageIdDigest;
  const javaVersionOutput = execute('docker', [
    'run', '--rm', '--pull=never', '--platform', IMAGE_PLATFORM, '--entrypoint', 'java', immutableImage,
    '-XshowSettings:properties', '-version',
  ]);
  const kafkaVersionOutput = execute('docker', [
    'run', '--rm', '--pull=never', '--platform', IMAGE_PLATFORM, '--entrypoint', '/opt/kafka/bin/kafka-topics.sh', immutableImage,
    '--version',
  ]);
  const compressionJarOutput = execute('docker', [
    'run', '--rm', '--pull=never', '--platform', IMAGE_PLATFORM, '--entrypoint', 'sh', immutableImage,
    '-ec',
    'set -- /opt/kafka/libs/lz4-java-*.jar; test "$#" -eq 1; sha256sum "$1"; set -- /opt/kafka/libs/snappy-java-*.jar; test "$#" -eq 1; sha256sum "$1"',
  ]);
  return validateKafkaTestImageRuntime({ identity, javaVersionOutput, kafkaVersionOutput, compressionJarOutput });
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function verifyLoadedImageIdentity(metadataJson, actionDigest, image, ociArchivePath, expectedRef) {
  if (!ociArchivePath) throw new Error('Kafka image verification requires the preserved OCI archive.');
  const identityInspect = sanitizeDockerImageInspect(JSON.stringify([image]), IMAGE_PLATFORM);
  const identity = verifyBuildxImageMetadata({
    metadataJson,
    actionDigest,
    imageInspectJson: identityInspect,
    expectedPlatform: IMAGE_PLATFORM,
    expectedRef,
    ociArchivePath,
  });
  return {
    manifestDigest: identity.manifestDigest,
    configDigest: identity.configDigest,
    mediaType: identity.mediaType,
    dockerImageIdKind: identity.dockerEngineIdKind,
    archiveSha256: identity.archiveSha256,
  };
}

function capture(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 5 * 1024 * 1024 });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  if (result.error || result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed: ${(result.error?.message ?? output).trim()}`);
  }
  return output;
}

function main() {
  const imageRef = process.env.KAFKA_IMAGE_REF ?? '';
  const buildDigest = process.env.KAFKA_BUILD_DIGEST ?? '';
  const buildMetadataJson = process.env.KAFKA_BUILD_METADATA_JSON ?? '';
  const ociArchivePath = process.env.KAFKA_OCI_ARCHIVE_PATH ?? '';
  const dockerfilePath = path.resolve('deployment/Dockerfile.kafka');
  const dockerfileText = readFileSync(dockerfilePath, 'utf8');
  const verified = runKafkaImageVerification({
    imageRef,
    buildDigest,
    buildMetadataJson,
    ociArchivePath,
    dockerfileText,
  });
  const repoPath = process.cwd().replaceAll('\\', '/');
  const testedSha = capture('git', ['-c', `safe.directory=${repoPath}`, 'rev-parse', 'HEAD']).trim();
  const expectedSha = process.env.GITHUB_SHA;
  if (expectedSha && testedSha !== expectedSha) {
    throw new Error(`Checked-out revision ${testedSha} differs from GitHub tested SHA ${expectedSha}.`);
  }
  const evidence = {
    schemaVersion: 1,
    testedGitSha: testedSha,
    workflow: process.env.GITHUB_WORKFLOW ?? null,
    job: process.env.GITHUB_JOB ?? null,
    runId: process.env.GITHUB_RUN_ID ?? null,
    runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
    buildxActionDigest: buildDigest,
    ...verified,
  };
  const producerEvidencePath = process.env.KAFKA_PRODUCER_EVIDENCE_PATH;
  if (producerEvidencePath) {
    const producerEvidence = JSON.parse(readFileSync(producerEvidencePath, 'utf8'));
    Object.assign(evidence, bindKafkaProducerEvidence(evidence, producerEvidence, {
      artifactId: process.env.KAFKA_PRODUCER_ARTIFACT_ID,
      producerAttempt: process.env.KAFKA_PRODUCER_ATTEMPT,
    }));
  }
  const outputPath = path.resolve('target/kafka-test-image-evidence.json');
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(evidence, null, 2)}\n`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT,
      `image-id-digest=${verified.imageIdDigest}\nbuildx-manifest-digest=${verified.buildxManifestDigest}\nbuildx-config-digest=${verified.buildxConfigDigest}\noci-archive-sha256=${verified.buildxOciArchiveSha256}\nrecipe-sha256=${verified.dockerfileSha256}\n`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      `## Patched Kafka Test Image\n\n- tested SHA: \`${testedSha}\`\n- image: \`${verified.imageRef}\`\n- Buildx manifest digest: \`${verified.buildxManifestDigest}\`\n- loaded Docker image ID: \`${verified.imageIdDigest}\`\n- platform: \`${verified.imagePlatform}\`\n- OCI archive SHA-256: \`${verified.buildxOciArchiveSha256}\`\n- Dockerfile SHA-256: \`${verified.dockerfileSha256}\`\n- Kafka: ${verified.kafkaVersion}\n- Temurin: ${verified.javaVersion}\n- compression jar SHA-256: lz4 \`${verified.compressionJars['lz4-java'].sha256}\`, snappy \`${verified.compressionJars['snappy-java'].sha256}\`\n- runtime user: \`${verified.dockerUser}\`\n`);
  }
  process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
}

export function bindKafkaProducerEvidence(evidence, producerEvidence, { artifactId, producerAttempt }) {
  const normalizedAttempt = String(producerAttempt ?? '');
  const consumerAttempt = String(evidence.runAttempt ?? '');
  if (!/^\d+$/.test(String(artifactId ?? '')) || !/^\d+$/.test(normalizedAttempt)
    || !/^\d+$/.test(consumerAttempt) || normalizedAttempt !== consumerAttempt
    || producerEvidence?.runId !== evidence.runId
    || producerEvidence?.testedGitSha !== evidence.testedGitSha
    || String(producerEvidence?.runAttempt ?? '') !== normalizedAttempt) {
    throw new Error('Selected Kafka producer artifact ID, revision, run, or attempt does not match this consumer attempt; re-run all jobs so producer and consumers emit complete same-attempt evidence.');
  }
  const preservedFields = [
      'testedGitSha', 'runId', 'imageRef', 'imagePlatform', 'imageIdDigest',
      'dockerImageIdKind', 'buildxActionDigest', 'buildxManifestDigest', 'buildxConfigDigest',
      'buildxOciArchiveSha256', 'dockerfileSha256', 'kafkaVersion', 'javaVersion',
      'kafkaArchiveSha512', 'compressionJars', 'dockerUser',
    ];
  for (const field of preservedFields) {
    if (JSON.stringify(producerEvidence[field]) !== JSON.stringify(evidence[field])) {
      throw new Error(`Downloaded Kafka image producer evidence does not match the loaded artifact field ${field}.`);
    }
  }
  return { producerArtifactId: String(artifactId), producerRunAttempt: normalizedAttempt };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
