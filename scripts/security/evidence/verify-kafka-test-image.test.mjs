import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import {
  KAFKA_TEST_IMAGE,
  bindKafkaProducerEvidence,
  runKafkaImageVerification,
  validateKafkaTestImageEvidence,
} from './verify-kafka-test-image.mjs';
import { createOciImageArchive } from './oci-image-archive.test-support.mjs';

const fixture = createOciImageArchive({ imageRef: KAFKA_TEST_IMAGE });
after(() => fixture.cleanup());
const { manifestDigest, configDigest } = fixture;
const metadata = JSON.stringify(fixture.metadata);
const dockerfileText = readFileSync(new URL('../../../deployment/Dockerfile.kafka', import.meta.url), 'utf8');

function validEvidence(overrides = {}) {
  return {
    imageRef: KAFKA_TEST_IMAGE,
    buildDigest: manifestDigest,
    buildMetadataJson: metadata,
    ociArchivePath: fixture.archivePath,
    image: {
      Id: configDigest,
      RepoTags: [KAFKA_TEST_IMAGE],
      Os: 'linux',
      Architecture: 'amd64',
      Config: {
        User: 'appuser',
        Entrypoint: ['/__cacert_entrypoint.sh'],
        Cmd: ['/etc/kafka/docker/run'],
        Labels: {
          'org.opencontainers.image.version': '4.4.0',
          'org.opencontainers.image.base.name': 'eclipse-temurin:25.0.5.1_2-jre-alpine-3.24',
          'org.opencontainers.image.base.digest': 'sha256:69c2a26e9894016e274c880fa542956d005b3755f84db765145185e87405bd89',
          'io.fdp.kafka.distribution.sha512': 'f5ceba8a265ab6bb2d68362b1f6859a95e15d60ef92ba83b43fdf065b557dc18e98d6383c15b9977320e25b3a2c8b6f11decb17b0fa6c0f163423793a0eb95cb',
          'io.fdp.java.version': '25.0.5.1+2',
        },
      },
    },
    javaVersionOutput: [
      '    java.version = 25.0.5.1',
      '    java.runtime.version = 25.0.5.1+2-LTS',
      '    java.vendor = Eclipse Adoptium',
    ].join('\n'),
    kafkaVersionOutput: '4.4.0',
    compressionJarOutput: [
      '02d1ceb848d510fce228f66febee3254978df7d70d53da472a98eb3b5cf9caaf  /opt/kafka/libs/lz4-java-1.14.1.jar',
      '1c03ce77b3f2e926c25a952612e372404d80bc88c6c8052bede964804fabd732  /opt/kafka/libs/snappy-java-1.1.10.12.jar',
    ].join('\n'),
    dockerfileText,
    ...overrides,
  };
}

test('accepts the loaded pinned Kafka image only when Buildx binds its manifest to the Engine image ID', () => {
  const result = validateKafkaTestImageEvidence(validEvidence());

  assert.equal(result.imageIdDigest, configDigest);
  assert.equal(result.dockerImageIdKind, 'config-digest');
  assert.equal(result.buildxManifestDigest, manifestDigest);
  assert.equal(result.imagePlatform, 'linux/amd64');
  assert.match(result.dockerfileSha256, /^[a-f0-9]{64}$/);
});

test('rejects a Kafka image built for a different platform', () => {
  assert.throws(() => validateKafkaTestImageEvidence(validEvidence({
    image: { ...validEvidence().image, Architecture: 'arm64' },
  })), /platform .* does not match linux\/amd64/);
});

test('rejects a tag that no longer resolves to the inspected Kafka image', () => {
  assert.throws(() => validateKafkaTestImageEvidence(validEvidence({
    image: { ...validEvidence().image, RepoTags: ['fdp-local/kafka:unreviewed'] },
  })), /tag does not resolve/);
});

test('rejects a loaded Engine image whose config is not the Buildx output config', () => {
  assert.throws(() => validateKafkaTestImageEvidence(validEvidence({
    image: { ...validEvidence().image, Id: `sha256:${'c'.repeat(64)}` },
  })), /not cryptographically bound to the verified source index or platform manifest and config/);
});

test('identity mismatch stops verification before any docker run probe', () => {
  const calls = [];
  const evidence = validEvidence();
  assert.throws(() => runKafkaImageVerification({
    ...evidence,
    execute(command, args) {
      calls.push({ command, args });
      return JSON.stringify([{ ...evidence.image, Id: `sha256:${'c'.repeat(64)}` }]);
    },
  }), /not cryptographically bound/);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args.slice(0, 2), ['image', 'inspect']);
});

test('runtime probes use the verified immutable image ID with pulls disabled', () => {
  const calls = [];
  const evidence = validEvidence();
  const result = runKafkaImageVerification({
    ...evidence,
    execute(command, args) {
      calls.push({ command, args });
      if (args[0] === 'image') return JSON.stringify([evidence.image]);
      if (args.includes('--entrypoint') && args[args.indexOf('--entrypoint') + 1] === 'java') return evidence.javaVersionOutput;
      if (args.includes('--entrypoint') && args[args.indexOf('--entrypoint') + 1] === '/opt/kafka/bin/kafka-topics.sh') return evidence.kafkaVersionOutput;
      return evidence.compressionJarOutput;
    },
  });
  const probes = calls.filter((call) => call.args[0] === 'run');
  assert.equal(probes.length, 3);
  for (const probe of probes) {
    assert.ok(probe.args.includes('--pull=never'));
    assert.ok(probe.args.includes(configDigest));
    assert.ok(!probe.args.includes(KAFKA_TEST_IMAGE));
  }
  assert.equal(result.imageIdDigest, configDigest);
});

test('accepts a containerd Engine manifest ID when its descriptor binds the Buildx config', () => {
  const image = validEvidence().image;
  const result = validateKafkaTestImageEvidence(validEvidence({
    image: {
      ...image,
      Id: manifestDigest,
      Descriptor: {
        digest: manifestDigest,
        mediaType: 'application/vnd.oci.image.manifest.v1+json',
        annotations: {
          'config.digest': configDigest,
          'io.containerd.image.name': 'docker.io/apache/kafka:4.4.0-temurin-25.0.5.1_2-r4',
          'org.opencontainers.image.created': '2026-11-28T13:08:29Z',
          'org.opencontainers.image.ref.name': '4.4.0-temurin-25.0.5.1_2-r4',
        },
      },
      RepoDigests: [`fdp-local/kafka@${manifestDigest}`],
    },
  }));

  assert.equal(result.dockerImageIdKind, 'manifest-descriptor');
  assert.equal(result.imageIdDigest, manifestDigest);
});

test('rejects a containerd manifest ID when its descriptor does not bind the Buildx config', () => {
  const image = validEvidence().image;
  assert.throws(() => validateKafkaTestImageEvidence(validEvidence({
    image: {
      ...image,
      Id: manifestDigest,
      Descriptor: {
        digest: manifestDigest,
        mediaType: 'application/vnd.oci.image.manifest.v1+json',
        annotations: { 'config.digest': `sha256:${'c'.repeat(64)}` },
      },
    },
  })), /descriptor config digest does not match the platform manifest config/);
});

test('rejects an incorrect Kafka runtime or replaced compression jar', () => {
  assert.throws(() => validateKafkaTestImageEvidence(validEvidence({
    javaVersionOutput: 'java.version = 25.0.4',
  })), /pinned patched Temurin/);
  assert.throws(() => validateKafkaTestImageEvidence(validEvidence({
    compressionJarOutput: '0000000000000000000000000000000000000000000000000000000000000000  /opt/kafka/libs/lz4-java-1.14.1.jar',
  })), /compression jars do not match/);
});

test('rejects an unreviewed Dockerfile input even when the labels still claim the expected versions', () => {
  assert.throws(() => validateKafkaTestImageEvidence(validEvidence({
    dockerfileText: 'FROM apache/kafka:latest',
  })), /Dockerfile is missing reviewed build inputs/);
});

test('binds a consumer to the authenticated effective producer attempt across partial reruns', () => {
  const identity = validateKafkaTestImageEvidence(validEvidence());
  const shared = {
    testedGitSha: 'a'.repeat(40),
    runId: '12345',
    ...identity,
  };
  const consumer = { ...shared, runAttempt: '2' };
  const producer = { ...shared, runAttempt: '1' };
  const bound = bindKafkaProducerEvidence(consumer, producer, { artifactId: '987654', producerAttempt: '1' });
  assert.deepEqual(bound, { producerArtifactId: '987654', producerRunAttempt: '1' });
  assert.throws(() => bindKafkaProducerEvidence(consumer, { ...producer, runAttempt: '2' }, {
    artifactId: '987654', producerAttempt: '1',
  }), /authenticated producer attempt/);
  assert.throws(() => bindKafkaProducerEvidence(consumer, producer, {
    artifactId: 'not-an-id', producerAttempt: '1',
  }), /authenticated producer attempt/);
  assert.throws(() => bindKafkaProducerEvidence({ ...consumer, testedGitSha: 'b'.repeat(40) }, producer, {
    artifactId: '987654', producerAttempt: '1',
  }), /authenticated producer attempt/);
});
