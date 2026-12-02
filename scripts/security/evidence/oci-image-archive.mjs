import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, lstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { IMAGE_MANIFEST_MEDIA_TYPES, isSha256Digest } from './image-identity.mjs';

const OCI_REF_NAME = 'org.opencontainers.image.ref.name';
const CONTAINERD_IMAGE_NAME = 'io.containerd.image.name';
const OCI_CONFIG_MEDIA_TYPE = 'application/vnd.oci.image.config.v1+json';
const DOCKER_CONFIG_MEDIA_TYPE = 'application/vnd.docker.container.image.v1+json';
const OCI_INDEX_MEDIA_TYPE = 'application/vnd.oci.image.index.v1+json';
const MAX_INDEX_BYTES = 8 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 32 * 1024 * 1024;
const MAX_CONFIG_BYTES = 64 * 1024 * 1024;
const windowsTar = process.platform === 'win32' && process.env.SystemRoot
  ? join(process.env.SystemRoot, 'System32', 'tar.exe')
  : null;
const systemTar = windowsTar && existsSync(windowsTar) ? windowsTar : 'tar';

export function normalizeOciImageReference(reference) {
  if (typeof reference !== 'string' || reference.length === 0 || reference.includes('@')) {
    throw new Error('OCI image reference must be a non-empty tagged reference.');
  }
  const slash = reference.lastIndexOf('/');
  const colon = reference.lastIndexOf(':');
  if (colon <= slash || colon === reference.length - 1) {
    throw new Error(`OCI image reference is missing a tag: ${reference}`);
  }
  let repository = reference.slice(0, colon).toLowerCase();
  const tag = reference.slice(colon + 1);
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(tag)) {
    throw new Error(`OCI image reference has an invalid tag: ${reference}`);
  }
  if (repository === 'index.docker.io' || repository.startsWith('index.docker.io/')) {
    repository = repository.replace(/^index\.docker\.io(?=\/|$)/, 'docker.io');
  } else if (repository === 'docker.io' || repository.startsWith('docker.io/')) {
    // Already canonical.
  } else {
    const first = repository.split('/')[0];
    if (!first.includes('.') && !first.includes(':') && first !== 'localhost') repository = `docker.io/${repository}`;
  }
  if (repository.startsWith('docker.io/') && repository.split('/').length === 2) {
    repository = `docker.io/library/${repository.slice('docker.io/'.length)}`;
  }
  if (!/^[a-z0-9.-]+(?::\d+)?(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)+$/.test(repository)) {
    throw new Error(`OCI image reference has an invalid repository: ${reference}`);
  }
  return `${repository}:${tag}`;
}

export function verifyOciIdentityEvidence({ identityEvidence, expectedRef, expectedPlatform, metadata, actionDigest }) {
  if (!identityEvidence || identityEvidence.schemaVersion !== 1) {
    throw new Error('Raw OCI image identity evidence has an unsupported schema.');
  }
  const expectedCanonicalRef = normalizeOciImageReference(expectedRef);
  if (identityEvidence.expectedRef !== expectedRef || identityEvidence.expectedPlatform !== expectedPlatform) {
    throw new Error('Raw OCI image identity evidence belongs to another image reference or platform.');
  }
  const [expectedOs, expectedArchitecture] = splitPlatform(expectedPlatform);
  const indexBytes = decodeRaw(identityEvidence.indexRawBase64, 'OCI index');
  const indexDigest = `sha256:${createHash('sha256').update(indexBytes).digest('hex')}`;
  if (identityEvidence.indexContentDigest !== indexDigest) {
    throw new Error('Raw OCI index bytes do not match their recorded SHA-256.');
  }
  const index = parseJson(indexBytes, 'OCI image index');
  if (index.schemaVersion !== 2 || !Array.isArray(index.manifests) || index.manifests.length === 0
    || (index.mediaType !== undefined && index.mediaType !== OCI_INDEX_MEDIA_TYPE)) {
    throw new Error('Raw OCI image index has an unsupported or incomplete descriptor structure.');
  }
  const selected = index.manifests.filter((descriptor) => {
    const platform = descriptor?.platform;
    return platform
      ? platform.os === expectedOs && platform.architecture === expectedArchitecture
      : index.manifests.length === 1;
  });
  if (selected.length !== 1) {
    throw new Error(`OCI archive has ${selected.length} unambiguous ${expectedPlatform} descriptors for the requested image.`);
  }
  const descriptor = selected[0];
  if (JSON.stringify(identityEvidence.selectedDescriptor) !== JSON.stringify(descriptor)) {
    throw new Error('Raw OCI selected descriptor differs from the descriptor retained from the image index.');
  }
  verifyReferenceAnnotations(descriptor, expectedCanonicalRef);
  if (!isSha256Digest(descriptor.digest) || !IMAGE_MANIFEST_MEDIA_TYPES.has(descriptor.mediaType)
    || !Number.isSafeInteger(descriptor.size) || descriptor.size <= 0) {
    throw new Error('OCI archive descriptor is not a supported content-addressed image manifest.');
  }
  const manifestBytes = decodeRaw(identityEvidence.platformManifestRawBase64, 'OCI platform manifest');
  if (manifestBytes.length !== descriptor.size || digestBytes(manifestBytes) !== descriptor.digest) {
    throw new Error('Raw OCI platform manifest bytes do not match their descriptor digest or size.');
  }
  const manifest = parseJson(manifestBytes, 'OCI platform manifest');
  if (manifest.schemaVersion !== 2 || manifest.mediaType !== descriptor.mediaType
    || !manifest.config || !isSha256Digest(manifest.config.digest)
    || ![OCI_CONFIG_MEDIA_TYPE, DOCKER_CONFIG_MEDIA_TYPE].includes(manifest.config.mediaType)
    || !Number.isSafeInteger(manifest.config.size) || manifest.config.size <= 0) {
    throw new Error('OCI platform manifest does not match its descriptor or has no valid config descriptor.');
  }
  const configBytes = decodeRaw(identityEvidence.configRawBase64, 'OCI image config');
  if (configBytes.length !== manifest.config.size || digestBytes(configBytes) !== manifest.config.digest) {
    throw new Error('Raw OCI config bytes do not match their descriptor digest or size.');
  }
  const config = parseJson(configBytes, 'OCI image config');
  if (config.os !== expectedOs || config.architecture !== expectedArchitecture) {
    throw new Error(`OCI image config platform ${config.os}/${config.architecture} does not match ${expectedPlatform}.`);
  }

  if (metadata && typeof metadata === 'object') {
    const metadataDescriptor = metadata['containerimage.descriptor'];
    if (metadata['containerimage.digest'] !== descriptor.digest
      || metadataDescriptor?.digest !== descriptor.digest
      || metadataDescriptor?.mediaType !== descriptor.mediaType
      || (metadataDescriptor?.size !== undefined && metadataDescriptor.size !== manifestBytes.length)
      || (metadata['containerimage.config.digest'] !== undefined
        && metadata['containerimage.config.digest'] !== manifest.config.digest)
      || (metadataDescriptor?.annotations?.['config.digest'] !== undefined
        && metadataDescriptor.annotations['config.digest'] !== manifest.config.digest)) {
      throw new Error('Buildx metadata disagrees with the content-addressed OCI archive manifest or config.');
    }
  }
  if (actionDigest !== undefined && (!isSha256Digest(actionDigest) || actionDigest !== descriptor.digest)) {
    throw new Error('Buildx action digest output does not match the hashed OCI platform manifest.');
  }
  return {
    indexContentDigest: indexDigest,
    manifestDigest: descriptor.digest,
    configDigest: manifest.config.digest,
    mediaType: descriptor.mediaType,
    indexMediaType: index.mediaType ?? OCI_INDEX_MEDIA_TYPE,
    selectedDescriptor: descriptor,
    expectedPlatform,
  };
}

export function verifyOciImageArchive({ archivePath, expectedRef, expectedPlatform, metadata, actionDigest }) {
  if (!archivePath || !expectedRef || !expectedPlatform) {
    throw new Error('OCI archive path, exact image reference, and expected platform are required.');
  }
  normalizeOciImageReference(expectedRef);
  const archiveStat = lstatSync(archivePath);
  if (!archiveStat.isFile() || !Number.isSafeInteger(archiveStat.size) || archiveStat.size <= 0) {
    throw new Error('OCI image archive is empty or has an invalid size.');
  }
  const archiveSha256 = sha256File(archivePath);
  const archiveEntries = readArchiveEntries(archivePath);
  const layoutBytes = readArchiveEntry(archivePath, archiveEntries, 'oci-layout', 1024);
  const layout = parseJson(layoutBytes, 'OCI layout descriptor');
  if (layout?.imageLayoutVersion !== '1.0.0') {
    throw new Error('OCI archive does not declare the supported image layout version 1.0.0.');
  }
  const indexBytes = readArchiveEntry(archivePath, archiveEntries, 'index.json', MAX_INDEX_BYTES);
  const index = parseJson(indexBytes, 'OCI image index');
  if (index.schemaVersion !== 2 || !Array.isArray(index.manifests) || index.manifests.length === 0) {
    throw new Error('OCI image archive index is missing its manifest descriptors.');
  }
  const [expectedOs, expectedArchitecture] = splitPlatform(expectedPlatform);
  const selected = index.manifests.filter((descriptor) => {
    const platform = descriptor?.platform;
    return platform
      ? platform.os === expectedOs && platform.architecture === expectedArchitecture
      : index.manifests.length === 1;
  });
  if (selected.length !== 1) {
    throw new Error(`OCI archive has ${selected.length} unambiguous ${expectedPlatform} descriptors for the requested image.`);
  }
  const descriptor = selected[0];
  const expectedCanonicalRef = normalizeOciImageReference(expectedRef);
  verifyReferenceAnnotations(descriptor, expectedCanonicalRef);
  if (!isSha256Digest(descriptor.digest) || !IMAGE_MANIFEST_MEDIA_TYPES.has(descriptor.mediaType)
    || !Number.isSafeInteger(descriptor.size) || descriptor.size <= 0) {
    throw new Error('OCI archive descriptor is not a supported content-addressed image manifest.');
  }
  const manifestBytes = readArchiveBlob(archivePath, archiveEntries, descriptor.digest, descriptor.size,
    MAX_MANIFEST_BYTES, 'manifest');
  const manifest = parseJson(manifestBytes, 'OCI platform manifest');
  if (manifest.schemaVersion !== 2 || manifest.mediaType !== descriptor.mediaType
    || !manifest.config || !isSha256Digest(manifest.config.digest)
    || ![OCI_CONFIG_MEDIA_TYPE, DOCKER_CONFIG_MEDIA_TYPE].includes(manifest.config.mediaType)
    || !Number.isSafeInteger(manifest.config.size) || manifest.config.size <= 0) {
    throw new Error('OCI platform manifest does not match its descriptor or has no valid config descriptor.');
  }
  const configBytes = readArchiveBlob(archivePath, archiveEntries, manifest.config.digest, manifest.config.size,
    MAX_CONFIG_BYTES, 'image config');
  const indexContentDigest = digestBytes(indexBytes);
  const rawIdentityEvidence = {
    schemaVersion: 1,
    expectedRef,
    expectedPlatform,
    indexContentDigest,
    indexRawBase64: indexBytes.toString('base64'),
    selectedDescriptor: descriptor,
    platformManifestRawBase64: manifestBytes.toString('base64'),
    configRawBase64: configBytes.toString('base64'),
  };
  const identity = verifyOciIdentityEvidence({
    identityEvidence: rawIdentityEvidence,
    expectedRef,
    expectedPlatform,
    metadata,
    actionDigest,
  });
  if (sha256File(archivePath) !== archiveSha256) {
    throw new Error('OCI image archive changed while its content-addressed identity was being verified.');
  }
  return {
    ...identity,
    archiveSha256,
    manifestContentDigest: identity.manifestDigest,
    configContentDigest: identity.configDigest,
    rawIdentityEvidence,
  };
}

function verifyReferenceAnnotations(descriptor, expectedCanonicalRef) {
  const annotations = descriptor?.annotations ?? {};
  if (!annotations || typeof annotations !== 'object' || Array.isArray(annotations)) {
    throw new Error('OCI image descriptor annotations are malformed.');
  }
  const fullReference = annotations[CONTAINERD_IMAGE_NAME];
  const referenceName = annotations[OCI_REF_NAME];
  if (fullReference !== undefined && (typeof fullReference !== 'string'
    || normalizeOciImageReference(fullReference) !== expectedCanonicalRef)) {
    throw new Error('OCI containerd image name annotation does not match the exact requested repository and tag.');
  }
  if (referenceName !== undefined && typeof referenceName !== 'string') {
    throw new Error('OCI ref.name annotation is malformed.');
  }
  const expectedTag = expectedCanonicalRef.slice(expectedCanonicalRef.lastIndexOf(':') + 1);
  let refNameMatchesFullReference = false;
  if (referenceName !== undefined) {
    try {
      refNameMatchesFullReference = normalizeOciImageReference(referenceName) === expectedCanonicalRef;
    } catch {
      refNameMatchesFullReference = false;
    }
  }
  const refNameMatchesTag = referenceName === expectedTag;
  if (fullReference === undefined && !refNameMatchesFullReference) {
    throw new Error('OCI archive does not independently establish the requested image repository and tag.');
  }
  if (referenceName !== undefined && !refNameMatchesFullReference && !refNameMatchesTag) {
    throw new Error('OCI ref.name annotation contradicts the requested image tag.');
  }
}

function readArchiveEntries(archivePath) {
  let listing;
  try {
    listing = execFileSync(systemTar, ['-tf', archivePath], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  } catch (error) {
    throw new Error(`Unable to list OCI image archive entries: ${error.message}`);
  }
  const names = listing.split(/\r?\n/).filter(Boolean).map((name) => name.replace(/^\.\//, ''));
  const seen = new Set();
  for (const name of names) {
    if (name.startsWith('/') || name.split('/').includes('..')) {
      throw new Error('OCI image archive contains an unsafe entry path.');
    }
    if (seen.has(name)) throw new Error(`OCI image archive contains duplicate entry ${name}.`);
    seen.add(name);
  }
  return seen;
}

function readArchiveEntry(archivePath, entries, member, maxBytes) {
  if (!entries.has(member)) throw new Error(`OCI image archive is missing required entry ${member}.`);
  try {
    return execFileSync(systemTar, ['-xOf', archivePath, '--', member], { maxBuffer: maxBytes + 1 });
  } catch (error) {
    throw new Error(`Unable to read ${member} from the OCI image archive: ${error.message}`);
  }
}

function readArchiveBlob(archivePath, entries, digest, expectedSize, maxBytes, description) {
  const member = `blobs/sha256/${digest.slice('sha256:'.length)}`;
  const bytes = readArchiveEntry(archivePath, entries, member, maxBytes);
  if (digestBytes(bytes) !== digest || expectedSize !== bytes.length) {
    throw new Error(`OCI ${description} bytes do not match their descriptor digest or size.`);
  }
  return bytes;
}

function splitPlatform(expectedPlatform) {
  const parts = expectedPlatform.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error('Expected image platform must use os/architecture form.');
  }
  return parts;
}

function decodeRaw(value, description) {
  if (typeof value !== 'string' || value.length === 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error(`${description} raw evidence is missing or not canonical base64.`);
  }
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) throw new Error(`${description} raw evidence has a non-canonical base64 encoding.`);
  return bytes;
}

function digestBytes(bytes) {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

function parseJson(bytes, description) {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Error(`${description} is not valid JSON.`);
  }
}

function sha256File(filePath) {
  const fd = openSync(filePath, 'r');
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytesRead;
    do {
      bytesRead = readSync(fd, buffer, 0, buffer.length, null);
      if (bytesRead > 0) hash.update(buffer.subarray(0, bytesRead));
    } while (bytesRead > 0);
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}
