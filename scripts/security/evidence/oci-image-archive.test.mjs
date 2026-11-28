import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createOciImageArchive } from './oci-image-archive.test-support.mjs';
import { verifyOciIdentityEvidence, verifyOciImageArchive } from './oci-image-archive.mjs';

const imageRef = 'fdp-local/oci-proof:revision';
const fixture = createOciImageArchive({ imageRef, includeConfigDigestMetadata: false });
after(() => fixture.cleanup());

test('verifies tagged BuildKit OCI exports with tag-only OCI ref.name and a full containerd image name', () => {
  const identity = verifyOciImageArchive({
    archivePath: fixture.archivePath,
    expectedRef: imageRef,
    expectedPlatform: 'linux/amd64',
    metadata: fixture.metadata,
    actionDigest: fixture.manifestDigest,
  });
  assert.equal(identity.manifestDigest, fixture.manifestDigest);
  assert.equal(identity.configDigest, fixture.configDigest);
  assert.equal(identity.archiveSha256, fixture.archiveSha256);
  assert.equal(identity.rawIdentityEvidence.indexContentDigest, fixture.indexContentDigest);
  assert.equal(identity.rawIdentityEvidence.selectedDescriptor.annotations['org.opencontainers.image.ref.name'], 'revision');
  assert.equal(identity.rawIdentityEvidence.selectedDescriptor.annotations['io.containerd.image.name'], imageRef);
});

test('rejects a different repository that reuses the expected tag', () => {
  assert.throws(() => verifyOciImageArchive({
    archivePath: fixture.archivePath,
    expectedRef: 'fdp-local/other:revision',
    expectedPlatform: 'linux/amd64',
    metadata: fixture.metadata,
    actionDigest: fixture.manifestDigest,
  }), /containerd image name annotation does not match/);
});

test('rejects a tag-only OCI ref.name when the full image name annotation is absent', () => {
  const incomplete = createOciImageArchive({ imageRef, fullReferenceAnnotation: null });
  try {
    assert.throws(() => verifyOciImageArchive({
      archivePath: incomplete.archivePath,
      expectedRef: imageRef,
      expectedPlatform: 'linux/amd64',
      metadata: incomplete.metadata,
      actionDigest: incomplete.manifestDigest,
    }), /does not independently establish/);
  } finally {
    incomplete.cleanup();
  }
});

test('rejects duplicate tar entries for raw OCI metadata', () => {
  const duplicate = createOciImageArchive({ imageRef, duplicateIndexEntry: true });
  try {
    assert.throws(() => verifyOciImageArchive({
      archivePath: duplicate.archivePath,
      expectedRef: imageRef,
      expectedPlatform: 'linux/amd64',
      metadata: duplicate.metadata,
      actionDigest: duplicate.manifestDigest,
    }), /duplicate entry index.json/);
  } finally {
    duplicate.cleanup();
  }
});

test('derives manifest and config digests when optional Buildx config metadata is absent', () => {
  const identity = verifyOciImageArchive({
    archivePath: fixture.archivePath,
    expectedRef: imageRef,
    expectedPlatform: 'linux/amd64',
    metadata: fixture.metadata,
    actionDigest: fixture.manifestDigest,
  });
  assert.equal(identity.manifestDigest, fixture.manifestDigest);
  assert.equal(identity.configDigest, fixture.configDigest);
});

test('rejects Buildx metadata whose config digest disagrees with the verified config bytes', () => {
  const metadata = {
    ...fixture.metadata,
    'containerimage.config.digest': `sha256:${'c'.repeat(64)}`,
  };
  assert.throws(() => verifyOciImageArchive({
    archivePath: fixture.archivePath,
    expectedRef: imageRef,
    expectedPlatform: 'linux/amd64',
    metadata,
    actionDigest: fixture.manifestDigest,
  }), /disagrees with the content-addressed OCI archive/);
});

test('rejects an archive whose selected platform differs from the requested platform', () => {
  const armFixture = createOciImageArchive({ imageRef, platform: 'linux/arm64' });
  try {
    assert.throws(() => verifyOciImageArchive({
      archivePath: armFixture.archivePath,
      expectedRef: imageRef,
      expectedPlatform: 'linux/amd64',
      metadata: armFixture.metadata,
      actionDigest: armFixture.manifestDigest,
    }), /unambiguous linux\/amd64 descriptors/);
  } finally {
    armFixture.cleanup();
  }
});

test('revalidates retained raw OCI evidence and rejects a tampered manifest chain', () => {
  const evidence = structuredClone(fixture.rawIdentityEvidence);
  assert.equal(verifyOciIdentityEvidence({
    identityEvidence: evidence,
    expectedRef: imageRef,
    expectedPlatform: 'linux/amd64',
  }).configDigest, fixture.configDigest);
  evidence.platformManifestRawBase64 = Buffer.from('{"schemaVersion":2}').toString('base64');
  assert.throws(() => verifyOciIdentityEvidence({
    identityEvidence: evidence,
    expectedRef: imageRef,
    expectedPlatform: 'linux/amd64',
  }), /manifest bytes do not match/);
});
