#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { expectedPackageEcosystems, expectedScanCategories } from './image-scan-contract.mjs';
import { createOciImageArchive } from './oci-image-archive.test-support.mjs';
import { buildWorkflowArtifactName } from './workflow-artifact-name.mjs';
import { evaluateImagePolicyDecision } from './image-policy-decision.mjs';
import { osPackageResults } from './trivy-package-identity.test-support.mjs';
import { SECURITY_POLICY } from '../config/policy.mjs';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const validator = resolve(scriptDirectory, 'validate-image-scan-evidence.mjs');
const testedGitSha = execFileSync('git', [
  '-c', `safe.directory=${process.cwd().replaceAll('\\', '/')}`, 'rev-parse', 'HEAD',
], { encoding: 'utf8' }).trim();
const runId = '46193392028';
const runAttempt = '1';
const imageRef = `fdp-local/alert-service:${testedGitSha}`;
const ociFixture = createOciImageArchive({ imageRef });
after(() => ociFixture.cleanup());
const imageIdDigest = ociFixture.configDigest;
const buildxManifestDigest = ociFixture.manifestDigest;
const platformManifestDigest = `sha256:${'3'.repeat(64)}`;
const artifactBase = 'backend-image-alert-service-security';
const artifactName = buildWorkflowArtifactName(artifactBase, { runId, runAttempt, testedGitSha });
const buildxMediaType = 'application/vnd.oci.image.manifest.v1+json';
const registryManifestMediaType = 'application/vnd.oci.image.manifest.v1+json';
const registryIndexMediaType = 'application/vnd.oci.image.index.v1+json';

function digest(bytes) {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

function jsonBytes(value) {
  return Buffer.from(JSON.stringify(value));
}

function databaseEvidence(metadata) {
  return {
    schemaVersion: metadata.Version,
    updatedAt: metadata.UpdatedAt,
    nextUpdate: metadata.NextUpdate,
    downloadedAt: metadata.DownloadedAt,
    databaseSha256: 'a'.repeat(64),
  };
}

function rawSbom() {
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    serialNumber: 'urn:uuid:123e4567-e89b-12d3-a456-426614174000',
    version: 1,
    metadata: {
      timestamp: '2026-11-26T00:00:00Z',
      tools: { components: [{ name: 'syft', version: '1.57.2', type: 'application' }] },
      component: { name: 'image', type: 'container' },
      properties: [],
    },
    components: [{
      name: 'alpine-baselayout', type: 'library', version: '3.6.5',
      purl: 'pkg:apk/alpine-baselayout@3.6.5', 'bom-ref': 'pkg:apk/alpine-baselayout@3.6.5',
    }, {
      name: 'alert-service-fixture', type: 'library', version: '1.0.0',
      purl: 'pkg:maven/example/alert-service-fixture@1.0.0', 'bom-ref': 'pkg:maven/example/alert-service-fixture@1.0.0',
    }, {
      name: 'alpine', type: 'operating-system', version: '3.24.4', 'bom-ref': 'os:alpine@3.24.4',
    }, {
      name: '/bin/service', type: 'file', 'bom-ref': 'file:/bin/service',
    }],
  };
}

function derivedIdentityProperties(evidence) {
  return [
    ['fraud-detection-platform:image-ref', evidence.imageRef],
    ['fraud-detection-platform:image-id', evidence.imageIdDigest],
    ['fraud-detection-platform:docker-engine-id-kind', evidence.dockerImageIdKind],
    ['fraud-detection-platform:docker-engine-config-digest', evidence.dockerEngineConfigDigest],
    ['fraud-detection-platform:docker-engine-descriptor-digest', evidence.dockerEngineDescriptorDigest ?? 'not-applicable'],
    ['fraud-detection-platform:docker-engine-descriptor-config-digest', evidence.dockerEngineDescriptorConfigDigest ?? 'not-applicable'],
    ['fraud-detection-platform:scanned-digest', evidence.scannedImageDigest],
    ['fraud-detection-platform:scanner-input-image-id', evidence.imageIdDigest],
    ['fraud-detection-platform:image-platform', evidence.imagePlatform],
    ['fraud-detection-platform:tested-git-sha', evidence.testedGitSha],
    ['fraud-detection-platform:source-image-digest', evidence.sourceImageDigest],
    ['fraud-detection-platform:source-manifest-media-type', evidence.sourceManifestMediaType],
    ['fraud-detection-platform:source-manifest-content-digest', evidence.sourceManifestContentDigest],
    ['fraud-detection-platform:platform-manifest-digest', evidence.platformManifestDigest],
    ['fraud-detection-platform:platform-manifest-content-digest', evidence.platformManifestContentDigest],
    ['fraud-detection-platform:platform-config-digest', evidence.platformConfigDigest],
    ...(evidence.buildxOciArchiveSha256
      ? [['fraud-detection-platform:buildx-oci-archive-sha256', evidence.buildxOciArchiveSha256]] : []),
  ].map(([name, value]) => ({ name, value }));
}

function baselineFixture() {
  const buildxMetadata = structuredClone(ociFixture.metadata);
  const evidence = {
    schemaVersion: 3,
    testedGitSha,
    workflowRunId: runId,
    workflowRunAttempt: runAttempt,
    imageRef,
    imagePlatform: 'linux/amd64',
    scannedImageDigest: imageIdDigest,
    scannedImageIdentitySource: 'docker-engine-image-id',
    imageIdDigest,
    dockerImageIdKind: 'config-digest',
    dockerEngineId: imageIdDigest,
    dockerEngineConfigDigest: imageIdDigest,
    dockerEngineDescriptorDigest: null,
    dockerEngineDescriptorMediaType: null,
    dockerEngineDescriptorConfigDigest: null,
    repoDigests: [],
    sourceImageDigest: buildxManifestDigest,
    sourceManifestMediaType: buildxMediaType,
    sourceManifestContentDigest: buildxManifestDigest,
    platformManifestDigest: buildxManifestDigest,
    platformManifestMediaType: buildxMediaType,
    platformManifestContentDigest: buildxManifestDigest,
    platformConfigDigest: imageIdDigest,
    buildxActionDigest: buildxManifestDigest,
    buildxDigest: buildxManifestDigest,
    buildxConfigDigest: imageIdDigest,
    buildxOciArchiveSha256: ociFixture.archiveSha256,
    buildxOciIdentity: ociFixture.rawIdentityEvidence,
  };
  const raw = rawSbom();
  const bound = structuredClone(raw);
  bound.metadata.properties.push(...derivedIdentityProperties(evidence));
  const trivyDatabaseMetadata = {
    Version: 2,
    UpdatedAt: '2026-11-28T00:00:00Z',
    NextUpdate: '2026-11-29T00:00:00Z',
    DownloadedAt: '2026-11-28T00:01:00Z',
  };
  const trivyJavaDatabaseMetadata = {
    Version: 1,
    UpdatedAt: '2026-11-28T00:00:00Z',
    NextUpdate: '2026-11-29T00:00:00Z',
    DownloadedAt: '2026-11-28T00:01:00Z',
  };
  return {
    inventory: {
      schemaVersion: 2,
      testedGitSha,
      runId,
      runAttempt,
      requiredScanJobs: ['backend'],
      expectedArtifacts: [{
        artifactBase,
        artifactName,
        logicalName: 'alert-service',
        imageRef,
        expectedPlatform: 'linux/amd64',
        source: 'buildx-loaded-image',
        expectedScanCategories: ['os-pkgs', 'lang-pkgs'],
      }],
    },
    evidence,
    dockerImageInspect: {
      Id: imageIdDigest,
      Os: 'linux',
      Architecture: 'amd64',
      RepoTags: [imageRef],
      RepoDigests: [],
    },
    result: {
      ...structuredClone(evidence),
      scannerInputImageId: imageIdDigest,
      artifactSha256: {},
      scanner: {
        name: 'trivy', version: 'v0.76.2', outcome: 'success', policy: 'HIGH,CRITICAL',
        reportedSeverities: 'UNKNOWN,LOW,MEDIUM,HIGH,CRITICAL',
        vulnerabilityDatabase: databaseEvidence(trivyDatabaseMetadata),
        javaDatabase: databaseEvidence(trivyJavaDatabaseMetadata),
      },
      sbom: { format: 'CycloneDX JSON', generator: 'syft', version: 'v1.57.2', outcome: 'success', bindingOutcome: 'success' },
    },
    trivyDatabaseMetadata,
    trivyJavaDatabaseMetadata,
    buildxMetadata,
    registryIdentity: null,
    trivy: {
      CreatedAt: '2026-11-28T00:02:00Z',
      SchemaVersion: 2,
      Trivy: { Version: '0.76.2' },
      ArtifactName: imageIdDigest,
      Metadata: { ImageID: imageIdDigest, OS: { Family: 'ubuntu', Name: 'Ubuntu 24.04' } },
      Results: [
        { ...structuredClone(osPackageResults[1]), Vulnerabilities: [] },
        { Target: 'app.jar', Class: 'lang-pkgs', Type: 'jar', Packages: [
          { Name: 'example:alert-service-fixture', Version: '1.0.0', Identifier: { PURL: 'pkg:maven/example/alert-service-fixture@1.0.0' } },
        ], Vulnerabilities: [] },
      ],
    },
    rawSbom: raw,
    boundSbom: bound,
  };
}

function useRegistryImage(fixture, sourceIsIndex = true) {
  fixture.buildxMetadata = null;
  const platformBytes = jsonBytes({
    schemaVersion: 2,
    mediaType: registryManifestMediaType,
    config: { mediaType: 'application/vnd.oci.image.config.v1+json', digest: imageIdDigest, size: 123 },
    layers: [],
  });
  const selectedDigest = digest(platformBytes);
  const sourceValue = sourceIsIndex
    ? {
      schemaVersion: 2,
      mediaType: registryIndexMediaType,
      manifests: [{
        mediaType: registryManifestMediaType,
        digest: selectedDigest,
        size: platformBytes.length,
        platform: { architecture: 'amd64', os: 'linux' },
      }],
    }
    : JSON.parse(platformBytes.toString('utf8'));
  const sourceBytes = sourceIsIndex ? jsonBytes(sourceValue) : platformBytes;
  const sourceDigest = digest(sourceBytes);
  const repository = 'registry.example/security/image:1';
  const registryImageRef = `${repository}@${sourceDigest}`;
  fixture.inventory.expectedArtifacts[0] = {
    ...fixture.inventory.expectedArtifacts[0],
    logicalName: 'maven-builder',
    imageRef: registryImageRef,
    source: 'registry-pinned',
    expectedScanCategories: expectedScanCategories({ logicalName: 'maven-builder', source: 'registry-pinned' }),
  };
  fixture.evidence.imageRef = registryImageRef;
  Object.assign(fixture.evidence, {
    dockerImageIdKind: 'config-digest',
    repoDigests: [`${repository.replace(/:1$/, '')}@${sourceDigest}`],
    sourceImageDigest: sourceDigest,
    sourceManifestMediaType: sourceIsIndex ? registryIndexMediaType : registryManifestMediaType,
    sourceManifestContentDigest: sourceDigest,
    platformManifestDigest: sourceIsIndex ? selectedDigest : sourceDigest,
    platformManifestMediaType: registryManifestMediaType,
    platformManifestContentDigest: sourceIsIndex ? selectedDigest : sourceDigest,
    platformConfigDigest: imageIdDigest,
    buildxActionDigest: null,
    buildxDigest: null,
    buildxConfigDigest: null,
    buildxOciArchiveSha256: null,
    buildxOciIdentity: null,
  });
  fixture.dockerImageInspect = {
    Id: imageIdDigest,
    Os: 'linux',
    Architecture: 'amd64',
    RepoTags: [],
    RepoDigests: [`${repository.replace(/:1$/, '')}@${sourceDigest}`],
  };
  fixture.result = {
    ...fixture.result,
    ...structuredClone(fixture.evidence),
    scannerInputImageId: imageIdDigest,
  };
  fixture.registryIdentity = {
    repository,
    expectedPlatform: 'linux/amd64',
    sourceManifestRawBase64: sourceBytes.toString('base64'),
    sourceImageDigest: sourceDigest,
    sourceManifestMediaType: sourceIsIndex ? registryIndexMediaType : registryManifestMediaType,
    sourceManifestContentDigest: sourceDigest,
    platformManifestRawBase64: platformBytes.toString('base64'),
    platformManifestDigest: sourceIsIndex ? selectedDigest : sourceDigest,
    platformManifestMediaType: registryManifestMediaType,
    platformManifestContentDigest: sourceIsIndex ? selectedDigest : sourceDigest,
    platformConfigDigest: imageIdDigest,
    dockerEngineId: imageIdDigest,
    dockerEngineIdKind: 'config-digest',
    dockerEngineConfigDigest: imageIdDigest,
    dockerEngineDescriptorDigest: null,
    dockerEngineDescriptorMediaType: null,
    dockerEngineDescriptorConfigDigest: null,
  };
  fixture.boundSbom = structuredClone(fixture.rawSbom);
  fixture.boundSbom.metadata.properties.push(...derivedIdentityProperties(fixture.evidence));
}

function useContainerdEngineId(fixture) {
  const manifestDigest = fixture.evidence.platformManifestDigest;
  const configDigest = fixture.evidence.platformConfigDigest;
  const mediaType = fixture.evidence.platformManifestMediaType;
  const descriptor = {
    digest: manifestDigest,
    mediaType,
    annotations: { 'config.digest': configDigest },
  };
  fixture.dockerImageInspect.Id = manifestDigest;
  fixture.dockerImageInspect.Descriptor = descriptor;
  fixture.evidence.imageIdDigest = manifestDigest;
  fixture.evidence.scannedImageDigest = manifestDigest;
  fixture.evidence.dockerEngineId = manifestDigest;
  fixture.evidence.dockerImageIdKind = 'manifest-descriptor';
  fixture.evidence.dockerEngineConfigDigest = configDigest;
  fixture.evidence.dockerEngineDescriptorDigest = manifestDigest;
  fixture.evidence.dockerEngineDescriptorMediaType = mediaType;
  fixture.evidence.dockerEngineDescriptorConfigDigest = configDigest;
  if (fixture.registryIdentity) {
    fixture.registryIdentity.dockerEngineId = manifestDigest;
    fixture.registryIdentity.dockerEngineIdKind = 'manifest-descriptor';
    fixture.registryIdentity.dockerEngineConfigDigest = configDigest;
    fixture.registryIdentity.dockerEngineDescriptorDigest = manifestDigest;
    fixture.registryIdentity.dockerEngineDescriptorMediaType = mediaType;
    fixture.registryIdentity.dockerEngineDescriptorConfigDigest = configDigest;
  }
  Object.assign(fixture.result, structuredClone(fixture.evidence), { scannerInputImageId: manifestDigest });
  fixture.trivy.ArtifactName = manifestDigest;
  fixture.trivy.Metadata.ImageID = manifestDigest;
  fixture.boundSbom = structuredClone(fixture.rawSbom);
  fixture.boundSbom.metadata.properties.push(...derivedIdentityProperties(fixture.evidence));
}

function useContainerdSourceIndexId(fixture) {
  const indexDigest = fixture.evidence.sourceImageDigest;
  const indexMediaType = fixture.evidence.sourceManifestMediaType;
  const configDigest = fixture.evidence.platformConfigDigest;
  fixture.dockerImageInspect.Id = indexDigest;
  fixture.dockerImageInspect.Descriptor = { digest: indexDigest, mediaType: indexMediaType, size: 512 };
  fixture.evidence.imageIdDigest = indexDigest;
  fixture.evidence.scannedImageDigest = indexDigest;
  fixture.evidence.dockerEngineId = indexDigest;
  fixture.evidence.dockerImageIdKind = 'source-index-descriptor';
  fixture.evidence.dockerEngineConfigDigest = configDigest;
  fixture.evidence.dockerEngineDescriptorDigest = indexDigest;
  fixture.evidence.dockerEngineDescriptorMediaType = indexMediaType;
  fixture.evidence.dockerEngineDescriptorConfigDigest = null;
  if (fixture.registryIdentity) {
    fixture.registryIdentity.dockerEngineId = indexDigest;
    fixture.registryIdentity.dockerEngineIdKind = 'source-index-descriptor';
    fixture.registryIdentity.dockerEngineConfigDigest = configDigest;
    fixture.registryIdentity.dockerEngineDescriptorDigest = indexDigest;
    fixture.registryIdentity.dockerEngineDescriptorMediaType = indexMediaType;
    fixture.registryIdentity.dockerEngineDescriptorConfigDigest = null;
  }
  Object.assign(fixture.result, structuredClone(fixture.evidence), { scannerInputImageId: indexDigest });
  fixture.trivy.ArtifactName = indexDigest;
  fixture.trivy.Metadata.ImageID = indexDigest;
  fixture.boundSbom = structuredClone(fixture.rawSbom);
  fixture.boundSbom.metadata.properties.push(...derivedIdentityProperties(fixture.evidence));
}

function runValidator(mutate = () => {}, enforcementMode = SECURITY_POLICY.vulnerabilityPolicy.mode) {
  const root = mkdtempSync(join(tmpdir(), 'fdp157-image-evidence-'));
  try {
    const inventoryPath = join(root, 'expected-inventory.json');
    const selectionPath = join(root, 'artifact-selection.json');
    const eventPath = join(root, 'event.json');
    const artifactDirectory = join(root, 'downloads', artifactName);
    mkdirSync(artifactDirectory, { recursive: true });
    const fixture = baselineFixture();
    mutate(fixture, artifactDirectory);
    writeFileSync(inventoryPath, `${JSON.stringify(fixture.inventory)}\n`);
    writeFileSync(selectionPath, `${JSON.stringify({
      schemaVersion: 2,
      repository: 'fixture/repo',
      repositoryId: '123',
      runId,
      aggregationAttempt: runAttempt,
      testedGitSha,
      workflowHeadSha: testedGitSha,
      eventName: 'push',
      workflowRef: 'refs/heads/main',
      pullRequest: null,
      workflowRun: {
        id: runId, runAttempt: Number(runAttempt), repository: 'fixture/repo', repositoryId: '123',
        headSha: testedGitSha, headRepository: 'fixture/repo', headRepositoryId: '123',
        eventName: 'push', mergeCommitParents: null,
      },
      selectedArtifacts: [{
        artifactBase,
        artifactName,
        artifactId: '123',
        archiveDigest: `sha256:${'b'.repeat(64)}`,
        sizeInBytes: 512,
        producerJobId: 'backend-images',
        producerJobRunId: '456',
        producerJobName: 'Docker Compose CI / Backend image / alert-service',
        producerAttempt: Number(runAttempt),
        producerStatus: 'completed',
        producerConclusion: 'success',
        testedGitSha,
        workflowHeadSha: testedGitSha,
        eventName: 'push',
        repositoryId: '123',
        runId,
        downloadGroup: 'images',
        download: true,
        producerOutput: false,
      }],
    })}\n`);
    writeFileSync(eventPath, JSON.stringify({
      repository: { id: 123, full_name: 'fixture/repo' }, after: testedGitSha,
      ref: 'refs/heads/main', deleted: false,
    }));
    const manifestSha256 = createHash('sha256').update(readFileSync(selectionPath)).digest('hex');
    writeFileSync(join(artifactDirectory, 'image-security-evidence.json'), `${JSON.stringify(fixture.evidence)}\n`);
    writeFileSync(join(artifactDirectory, 'docker-image-inspect.json'), `${JSON.stringify([fixture.dockerImageInspect])}\n`);
    writeFileSync(join(artifactDirectory, 'docker-image-inspect-after-scan.json'), `${JSON.stringify([fixture.dockerImageInspectAfterScan ?? fixture.dockerImageInspect])}\n`);
    writeFileSync(join(artifactDirectory, 'image-scan-result.json'), `${JSON.stringify(fixture.result)}\n`);
    if (!fixture.omitTrivyDatabaseMetadata) {
      writeFileSync(join(artifactDirectory, 'trivy-db-metadata.json'), `${JSON.stringify(fixture.trivyDatabaseMetadata)}\n`);
    }
    if (!fixture.omitTrivyJavaDatabaseMetadata) {
      writeFileSync(join(artifactDirectory, 'trivy-java-db-metadata.json'), `${JSON.stringify(fixture.trivyJavaDatabaseMetadata)}\n`);
    }
    if (fixture.buildxMetadata !== null) {
      writeFileSync(join(artifactDirectory, 'buildx-metadata.json'), `${JSON.stringify(fixture.buildxMetadata)}\n`);
    }
    if (fixture.registryIdentity) {
      writeFileSync(join(artifactDirectory, 'registry-image-identity.json'), `${JSON.stringify(fixture.registryIdentity)}\n`);
    }
    if (fixture.trivy !== null) writeFileSync(join(artifactDirectory, 'trivy-image.json'), `${JSON.stringify(fixture.trivy)}\n`);
    if (fixture.rawSbom !== null) writeFileSync(join(artifactDirectory, 'image.cdx.raw.json'), `${JSON.stringify(fixture.rawSbom)}\n`);
    if (fixture.boundSbom !== null) writeFileSync(join(artifactDirectory, 'image.cdx.json'), `${JSON.stringify(fixture.boundSbom)}\n`);
    if (fixture.ryukGoScan) {
      fixture.ryukGoScan.imageEvidenceSha256 = digestFile(join(artifactDirectory, 'image-security-evidence.json'));
      fixture.ryukGoScan.rawSbomSha256 = digestFile(join(artifactDirectory, 'image.cdx.raw.json'));
      writeFileSync(join(artifactDirectory, 'ryuk-go-scan.json'), `${JSON.stringify(fixture.ryukGoScan)}\n`);
    }
    if (fixture.trivy === 'invalid-json') writeFileSync(join(artifactDirectory, 'trivy-image.json'), '{');
    if (fixture.omitArtifact) rmSync(artifactDirectory, { recursive: true, force: true });

    if (!fixture.omitArtifact && fixture.trivy !== null && fixture.trivy !== 'invalid-json') {
      fixture.result.artifactSha256 = {
        evidence: digestFile(join(artifactDirectory, 'image-security-evidence.json')),
        dockerImageInspect: digestFile(join(artifactDirectory, 'docker-image-inspect.json')),
        dockerImageInspectAfterScan: digestFile(join(artifactDirectory, 'docker-image-inspect-after-scan.json')),
        trivy: digestFile(join(artifactDirectory, 'trivy-image.json')),
        trivyDatabaseMetadata: existsSync(join(artifactDirectory, 'trivy-db-metadata.json'))
          ? digestFile(join(artifactDirectory, 'trivy-db-metadata.json')) : null,
        trivyJavaDatabaseMetadata: existsSync(join(artifactDirectory, 'trivy-java-db-metadata.json'))
          ? digestFile(join(artifactDirectory, 'trivy-java-db-metadata.json')) : null,
        sbomRaw: digestFile(join(artifactDirectory, 'image.cdx.raw.json')),
        sbomBound: digestFile(join(artifactDirectory, 'image.cdx.json')),
        buildxMetadata: fixture.buildxMetadata === null ? null : digestFile(join(artifactDirectory, 'buildx-metadata.json')),
        registryIdentity: fixture.registryIdentity === null ? null : digestFile(join(artifactDirectory, 'registry-image-identity.json')),
      };
      if (fixture.resultHashMutation) fixture.result.artifactSha256 = fixture.resultHashMutation(fixture.result.artifactSha256);
      if (fixture.ryukGoScan) fixture.result.artifactSha256.ryukGoScan = digestFile(join(artifactDirectory, 'ryuk-go-scan.json'));
      writeFileSync(join(artifactDirectory, 'image-scan-result.json'), `${JSON.stringify(fixture.result)}\n`);
    }

    if (!fixture.omitArtifact && fixture.inventory?.expectedArtifacts?.[0]) {
      const fileHash = (name) => {
        const file = join(artifactDirectory, name);
        return existsSync(file) ? digestFile(file) : null;
      };
      const policyDecision = evaluateImagePolicyDecision({
        expected: {
          testedGitSha,
          runId,
          runAttempt,
          imageRef: fixture.inventory.expectedArtifacts[0].imageRef,
          imagePlatform: fixture.inventory.expectedArtifacts[0].expectedPlatform,
          logicalName: fixture.inventory.expectedArtifacts[0].logicalName,
          source: fixture.inventory.expectedArtifacts[0].source,
        },
        outcomes: {
          imageEvidence: 'success',
          trivy: fixture.result.scanner?.outcome ?? 'success',
          sbom: fixture.result.sbom?.outcome ?? 'success',
          sbomBinding: fixture.result.sbom?.bindingOutcome ?? 'success',
          identityRecheck: fileHash('docker-image-inspect-after-scan.json') ? 'success' : 'failure',
          scanResult: existsSync(join(artifactDirectory, 'image-scan-result.json')) ? 'success' : 'failure',
        },
        evidence: fixture.evidence,
        scanResult: fixture.result,
        trivyReport: fixture.trivy && fixture.trivy !== 'invalid-json' ? fixture.trivy : null,
        ryukGoScan: fixture.ryukGoScan,
        vulnerabilityDatabaseMetadata: fixture.omitTrivyDatabaseMetadata ? null : fixture.trivyDatabaseMetadata,
        javaDatabaseMetadata: fixture.omitTrivyJavaDatabaseMetadata ? null : fixture.trivyJavaDatabaseMetadata,
        dockerImageInspect: existsSync(join(artifactDirectory, 'docker-image-inspect.json'))
          ? readFileSync(join(artifactDirectory, 'docker-image-inspect.json'), 'utf8') : null,
        dockerImageInspectAfterScan: existsSync(join(artifactDirectory, 'docker-image-inspect-after-scan.json'))
          ? readFileSync(join(artifactDirectory, 'docker-image-inspect-after-scan.json'), 'utf8') : null,
        rawSbom: fixture.rawSbom,
        boundSbom: fixture.boundSbom,
        artifactHashes: {
          evidence: fileHash('image-security-evidence.json'),
          dockerInspect: fileHash('docker-image-inspect.json'),
          dockerImageInspectAfterScan: fileHash('docker-image-inspect-after-scan.json'),
          trivy: fileHash('trivy-image.json'),
          ryukGoScan: fileHash('ryuk-go-scan.json'),
          trivyDatabaseMetadata: fileHash('trivy-db-metadata.json'),
          trivyJavaDatabaseMetadata: fileHash('trivy-java-db-metadata.json'),
          rawSbom: fileHash('image.cdx.raw.json'),
          boundSbom: fileHash('image.cdx.json'),
        },
      }, enforcementMode);
      fixture.policyDecisionMutation?.(policyDecision);
      if (!fixture.omitPolicyDecision) {
        writeFileSync(join(artifactDirectory, 'image-policy-decision.json'), `${JSON.stringify(policyDecision)}\n`);
      }
    }

    let validatorPath = validator;
    if (enforcementMode !== SECURITY_POLICY.vulnerabilityPolicy.mode) {
      const fixtureSecurity = join(root, 'security');
      cpSync(resolve(scriptDirectory, '..'), fixtureSecurity, {
        recursive: true,
        filter: (source) => !/(?:node_modules|\.test\.mjs)$/.test(source),
      });
      const policy = structuredClone(SECURITY_POLICY);
      policy.vulnerabilityPolicy.mode = enforcementMode;
      writeFileSync(join(fixtureSecurity, 'config', 'security-policy.json'), JSON.stringify(policy));
      validatorPath = join(fixtureSecurity, 'evidence', 'validate-image-scan-evidence.mjs');
    }
    const result = spawnSync(process.execPath, [validatorPath, inventoryPath, join(root, 'downloads'), selectionPath], {
      encoding: 'utf8',
      env: {
        ...process.env,
        TESTED_GIT_SHA: testedGitSha,
        GITHUB_RUN_ID: runId,
        GITHUB_RUN_ATTEMPT: runAttempt,
        GITHUB_REPOSITORY: 'fixture/repo',
        GITHUB_REPOSITORY_ID: '123',
        GITHUB_SHA: testedGitSha,
        GITHUB_REF: 'refs/heads/main',
        GITHUB_EVENT_NAME: 'push',
        GITHUB_EVENT_PATH: eventPath,
        ARTIFACT_SELECTION_SHA256: manifestSha256,
        IMAGE_SCAN_JOB_RESULTS: JSON.stringify(fixture.jobResults ?? { backend: 'success' }),
      },
    });
    result.summary = readFileSync(join(root, 'validated-image-scan-summary.json'), 'utf8');
    return result;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('writes a failure summary when the expected inventory is not an object', () => {
  const result = runValidator((fixture) => { fixture.inventory = null; });
  assert.notEqual(result.status, 0);
  const summary = JSON.parse(result.summary);
  assert.equal(summary.outcome, 'failure');
  assert.equal(summary.scanStatus, 'failure');
  assert.equal(summary.expectedArtifactCount, null);
  assert.match(summary.failures.join('\n'), /Expected image inventory must be a JSON object/i);
});

function digestFile(file) {
  return createHash('sha256').update(requireFile(file)).digest('hex');
}

function requireFile(file) {
  return readFileSync(file);
}

test('accepts complete Buildx metadata, immutable scanner input, and raw/bound SBOM evidence', () => {
  const result = runValidator();
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('rejects image evidence from another workflow run', () => {
  const result = runValidator((fixture) => { fixture.evidence.workflowRunId = '46193392029'; });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /different workflow run or attempt/i);
});

test('rejects image evidence from another workflow attempt', () => {
  const result = runValidator((fixture) => { fixture.evidence.workflowRunAttempt = '2'; });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /different workflow run or attempt/i);
});

test('accepts an omitted optional Buildx config digest only when independently derived image evidence remains present', () => {
  const result = runValidator((fixture) => {
    delete fixture.buildxMetadata['containerimage.config.digest'];
    delete fixture.buildxMetadata['containerimage.descriptor'].annotations['config.digest'];
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('rejects Buildx evidence that omits the hash of the OCI archive used for independent config derivation', () => {
  const result = runValidator((fixture) => {
    fixture.evidence.buildxOciArchiveSha256 = null;
    fixture.result.buildxOciArchiveSha256 = null;
    fixture.boundSbom = structuredClone(fixture.rawSbom);
    fixture.boundSbom.metadata.properties.push(...derivedIdentityProperties(fixture.evidence));
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /hashed OCI export does not bind/i);
});

test('accepts a pinned OCI index with a hashed platform manifest and matching config', () => {
  const result = runValidator((fixture) => useRegistryImage(fixture, true));
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('accepts a direct pinned platform manifest', () => {
  const result = runValidator((fixture) => useRegistryImage(fixture, false));
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('accepts a containerd image ID bound through the Engine descriptor and config annotation', () => {
  const result = runValidator((fixture) => useContainerdEngineId(fixture));
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('accepts a pinned registry image whose Engine ID is its selected platform manifest', () => {
  const result = runValidator((fixture) => {
    useRegistryImage(fixture, true);
    useContainerdEngineId(fixture);
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('accepts a containerd Engine ID bound to a verified OCI source index and selected platform manifest', () => {
  const result = runValidator((fixture) => {
    useRegistryImage(fixture, true);
    useContainerdSourceIndexId(fixture);
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('rejects Docker inspect evidence that includes environment or configuration fields', () => {
  const result = runValidator((fixture) => {
    fixture.dockerImageInspect.Config = { Env: ['TOKEN=must-not-be-persisted'] };
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /outside the sanitized identity allowlist/i);
});

test('rejects a Docker Engine descriptor whose config annotation differs from the hashed manifest', () => {
  const result = runValidator((fixture) => {
    useContainerdEngineId(fixture);
    fixture.dockerImageInspect.Descriptor.annotations['config.digest'] = platformManifestDigest;
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /descriptor config digest|not cryptographically bound/i);
});

test('rejects a Docker Engine source index ID whose descriptor does not match the pinned source index', () => {
  const result = runValidator((fixture) => {
    useRegistryImage(fixture, true);
    useContainerdSourceIndexId(fixture);
    fixture.dockerImageInspect.Descriptor.digest = platformManifestDigest;
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /descriptor does not match|not cryptographically bound/i);
});

test('rejects a local image tag that resolves to a different Engine identity after scanning', () => {
  const result = runValidator((fixture) => {
    fixture.dockerImageInspectAfterScan = { ...fixture.dockerImageInspect, Id: platformManifestDigest };
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /changed after scan execution/i);
});

test('rejects a missing artifact directory', () => {
  const result = runValidator((fixture) => { fixture.omitArtifact = true; });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /missing/i);
});

test('rejects an unexpected artifact directory', () => {
  const result = runValidator((_fixture, artifactDirectory) => mkdirSync(join(dirname(artifactDirectory), 'unexpected')));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /unexpected/i);
});

test('rejects a duplicate inventory artifact name', () => {
  const result = runValidator((fixture) => fixture.inventory.expectedArtifacts.push({ ...fixture.inventory.expectedArtifacts[0] }));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /more than once/i);
});

test('rejects malformed Trivy JSON', () => {
  const result = runValidator((fixture) => { fixture.trivy = 'invalid-json'; });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /invalid JSON/i);
});

test('rejects a Trivy report whose Docker image ID differs from the immutable scanner input', () => {
  const result = runValidator((fixture) => { fixture.trivy.Metadata.ImageID = platformManifestDigest; });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Docker Engine image ID used as scanner input/i);
});

test('rejects a Trivy report for a different immutable image reference', () => {
  const result = runValidator((fixture) => { fixture.trivy.ArtifactName = 'registry.example/unexpected@sha256:abc'; });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /scanner input/i);
});

test('producer and aggregator reject versionless packages, malformed PURLs, and changed bound SBOM content', () => {
  const missingVersion = runValidator((fixture) => { delete fixture.trivy.Results[0].Packages[0].Version; });
  assert.notEqual(missingVersion.status, 0);
  assert.match(missingVersion.stderr, /malformed package identity/i);

  const malformedPurl = runValidator((fixture) => {
    fixture.trivy.Results[0].Packages[0].Identifier.PURL = 'pkg:broken';
  });
  assert.notEqual(malformedPurl.status, 0);
  assert.match(malformedPurl.stderr, /invalid package URL/i);

  const changedSbom = runValidator((fixture) => { fixture.boundSbom.components[0].version = '9.9.9'; });
  assert.notEqual(changedSbom.status, 0);
  assert.match(changedSbom.stderr, /changed raw Syft SBOM evidence/i);
});

test('aggregation recomputes the epoch check independently on the same Ubuntu fixture', () => {
  const result = runValidator((fixture) => {
    fixture.trivy.Results[0].Packages[0].Epoch = 2;
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /epoch does not match/i);
});

test('rejects empty Trivy results when OS and application package categories are expected', () => {
  const result = runValidator((fixture) => { fixture.trivy.Results = []; });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /missing expected os-pkgs|missing expected lang-pkgs|Results is empty/i);
});

test('rejects absent, null, and wrong-type Trivy results without aborting aggregation', () => {
  for (const mutate of [
    (fixture) => { delete fixture.trivy.Results; },
    (fixture) => { fixture.trivy.Results = null; },
    (fixture) => { fixture.trivy.Results = {}; },
  ]) {
    const result = runValidator(mutate);
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stderr, /uncaught exception|UnhandledPromiseRejection/i);
    assert.match(result.stderr, /expected report structure|missing expected os-pkgs|missing expected lang-pkgs/i);
  }
});

test('requires OS and language package categories for all historical alert-service images', () => {
  for (const logicalName of [
    'fdp37-alert-service-image-security',
    'fdp38-alert-service-fixture-image-security',
    'fdp39-release-image-security',
    'fdp39-fixture-image-security',
  ]) {
    assert.deepEqual(expectedScanCategories({ logicalName, source: 'buildx-loaded-image' }), ['os-pkgs', 'lang-pkgs']);
    const result = runValidator((fixture) => {
      fixture.inventory.expectedArtifacts[0].logicalName = logicalName;
      fixture.inventory.expectedArtifacts[0].expectedScanCategories = ['os-pkgs'];
    });
    assert.notEqual(result.status, 0, `${logicalName} must reject an omitted language package category`);
    assert.match(result.stderr, /expected scan categories do not match its image type/i);
  }
});

test('requires image-specific language ecosystems in both Trivy and independent Syft inventories', () => {
  assert.deepEqual(expectedPackageEcosystems({ logicalName: 'mongodb' }), ['npm']);
  assert.deepEqual(expectedPackageEcosystems({ logicalName: 'grafana' }), ['golang', 'npm']);
  assert.deepEqual(expectedPackageEcosystems({ logicalName: 'python-runtime' }), ['pypi']);
  assert.deepEqual(expectedPackageEcosystems({ logicalName: 'analyst-console-ui' }), []);

  const missingTrivyPackage = runValidator((fixture) => {
    delete fixture.trivy.Results[1].Packages[0].Identifier.PURL;
  });
  assert.notEqual(missingTrivyPackage.status, 0);
  assert.match(missingTrivyPackage.stderr, /missing expected maven package identities/i);

  const missingSbomPackage = runValidator((fixture) => {
    fixture.rawSbom.components = fixture.rawSbom.components.filter((component) =>
      typeof component.purl !== 'string' || !component.purl.startsWith('pkg:maven/'));
    fixture.boundSbom = structuredClone(fixture.rawSbom);
    fixture.boundSbom.metadata.properties.push(...derivedIdentityProperties(fixture.evidence));
  });
  assert.notEqual(missingSbomPackage.status, 0);
  assert.match(missingSbomPackage.stderr, /independent Syft SBOM is missing expected maven/i);
});

test('rejects an image SBOM with incomplete package identity', () => {
  const result = runValidator((fixture) => {
    delete fixture.rawSbom.components[0].purl;
    fixture.boundSbom = structuredClone(fixture.rawSbom);
    fixture.boundSbom.metadata.properties.push(...derivedIdentityProperties(fixture.evidence));
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /incomplete package component identity/i);
});

test('rejects a malformed SBOM package URL in aggregation', () => {
  const result = runValidator((fixture) => {
    fixture.rawSbom.components[1].purl = 'pkg:maven/%ZZ/alert-service-fixture@1.0.0';
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /malformed package URL/i);
});

test('records malformed CycloneDX structure as an artifact failure instead of crashing', () => {
  const result = runValidator((fixture) => { fixture.boundSbom = {}; });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /CycloneDX JSON document/i);
  const summary = JSON.parse(result.summary);
  assert.equal(summary.outcome, 'failure');
  assert.equal(summary.scanStatus, 'failure');
  assert.equal(summary.artifactDiagnostics[0].status, 'failure');
  assert.match(summary.artifactDiagnostics[0].failures.join('\n'), /not a populated CycloneDX JSON document/i);
});

test('rejects a failed scanner outcome', () => {
  const result = runValidator((fixture) => { fixture.result.scanner.outcome = 'failure'; });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Trivy did not complete/i);
});

for (const severity of ['HIGH', 'CRITICAL']) {
  test(`independently counts a ${severity} finding in either central policy mode`, () => {
    const addFinding = (fixture) => {
      fixture.trivy.Results[1].Vulnerabilities = [{
        ...validImageFinding(), Severity: severity,
      }];
    };
    const reporting = runValidator(addFinding);
    const enforcing = runValidator(addFinding, 'enforce');
    assert.equal(reporting.status, 0, reporting.stderr);
    assert.equal(enforcing.status, 1, enforcing.stderr);
    assert.match(enforcing.stderr, new RegExp(`reports ${severity}`, 'i'));
    for (const result of [reporting, enforcing]) {
      const [artifact] = JSON.parse(result.summary).artifacts;
      assert.equal(artifact.vulnerabilityStatus, 'FINDINGS_PRESENT');
      assert.equal(artifact.severityCounts[severity], 1);
    }
  });
}

test('retains LOW findings without changing the HIGH/CRITICAL blocking threshold', () => {
  const result = runValidator((fixture) => {
    fixture.trivy.Results[1].Vulnerabilities = [{
      Severity: 'LOW', VulnerabilityID: 'TEST-LOW', PkgName: 'alert-service-fixture', InstalledVersion: '1.0.0',
    }];
  });
  assert.equal(result.status, 0);
});

test('retains MEDIUM findings without changing the HIGH/CRITICAL blocking threshold', () => {
  const result = runValidator((fixture) => {
    fixture.trivy.Results[1].Vulnerabilities = [{
      Severity: 'MEDIUM', VulnerabilityID: 'TEST-MEDIUM', PkgName: 'alert-service-fixture', InstalledVersion: '1.0.0',
    }];
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('rejects missing or producer-forged image policy decisions', () => {
  const missing = runValidator((fixture) => { fixture.omitPolicyDecision = true; });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /image-policy-decision\.json.*missing/i);

  const forged = runValidator((fixture) => {
    fixture.trivy.Results[1].Vulnerabilities = [{
      Severity: 'HIGH', VulnerabilityID: 'TEST-HIGH', PkgName: 'alert-service-fixture', InstalledVersion: '1.0.0',
    }];
    fixture.policyDecisionMutation = (decision) => { decision.vulnerabilityStatus = 'CLEAN'; };
  });
  assert.notEqual(forged.status, 0);
  assert.match(forged.stderr, /producer policy decision does not match/i);
});

test('rejects malformed image vulnerability records while retaining artifact diagnostics', () => {
  for (const vulnerability of [null, {}, { ...validImageFinding(), Severity: 'SEVERE' },
    { ...validImageFinding(), FixedVersion: { version: '2.0.0' } }]) {
    const result = runValidator((fixture) => { fixture.trivy.Results[1].Vulnerabilities = [vulnerability]; });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /malformed vulnerability evidence/i);
    const summary = JSON.parse(result.summary);
    assert.equal(summary.artifactDiagnostics[0].status, 'failure');
  }
});

function validImageFinding() {
  return {
    VulnerabilityID: 'CVE-2026-12345',
    PkgName: 'alert-service-fixture',
    InstalledVersion: '1.0.0',
    Severity: 'HIGH',
  };
}

test('rejects stale revision evidence', () => {
  const result = runValidator((fixture) => { fixture.evidence.testedGitSha = 'b'.repeat(40); });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /different Git SHA/i);
});

test('rejects a changed Buildx descriptor to manifest relation', () => {
  const result = runValidator((fixture) => {
    fixture.buildxMetadata['containerimage.descriptor'].digest = platformManifestDigest;
    assert.notEqual(fixture.buildxMetadata['containerimage.descriptor'].digest, fixture.evidence.buildxDigest);
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Buildx descriptor does not bind/i);
});

test('rejects a changed Buildx config relation even when evidence copies agree', () => {
  const result = runValidator((fixture) => {
    const wrongConfig = `sha256:${'4'.repeat(64)}`;
    fixture.buildxMetadata['containerimage.config.digest'] = wrongConfig;
    fixture.buildxMetadata['containerimage.descriptor'].annotations['config.digest'] = wrongConfig;
    assert.notEqual(wrongConfig, fixture.evidence.imageIdDigest);
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Buildx action output differs|loaded Docker image ID does not match Buildx/i);
});

test('rejects missing Buildx exporter metadata', () => {
  const result = runValidator((fixture) => { fixture.buildxMetadata = null; });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /buildx-metadata\.json is missing/i);
});

test('rejects coordinated evidence and result mutation when exporter metadata disagrees', () => {
  const result = runValidator((fixture) => {
    const wrongImageId = `sha256:${'5'.repeat(64)}`;
    fixture.evidence.imageIdDigest = wrongImageId;
    fixture.evidence.scannedImageDigest = wrongImageId;
    fixture.evidence.platformConfigDigest = wrongImageId;
    fixture.evidence.buildxConfigDigest = wrongImageId;
    Object.assign(fixture.result, {
      imageIdDigest: wrongImageId,
      scannedImageDigest: wrongImageId,
      platformConfigDigest: wrongImageId,
      buildxConfigDigest: wrongImageId,
      scannerInputImageId: wrongImageId,
    });
    fixture.boundSbom = structuredClone(fixture.rawSbom);
    fixture.boundSbom.metadata.properties.push(...derivedIdentityProperties(fixture.evidence));
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Docker Engine config digest|cryptographically bound|Buildx action output/i);
});

test('rejects a bound SBOM whose image ID differs from its raw source and evidence', () => {
  const result = runValidator((fixture) => {
    const property = fixture.boundSbom.metadata.properties.find((entry) => entry.name === 'fraud-detection-platform:image-id');
    property.value = platformManifestDigest;
    assert.notEqual(property.value, fixture.evidence.imageIdDigest);
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SBOM identity binding fraud-detection-platform:image-id/i);
});

test('rejects a raw SBOM that already contains derived identity metadata', () => {
  const result = runValidator((fixture) => {
    fixture.rawSbom.metadata.properties.push({ name: 'fraud-detection-platform:image-id', value: imageIdDigest });
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /raw SBOM already contains derived identity properties/i);
});

test('rejects a missing Trivy scan report', () => {
  const result = runValidator((fixture) => { fixture.trivy = null; });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /trivy-image\.json is missing/i);
});

test('requires image scan evidence to declare every configured report severity', () => {
  const result = runValidator((fixture) => { fixture.result.scanner.reportedSeverities = 'HIGH,CRITICAL'; });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /required version, report scope/i);
});

test('rejects missing vulnerability database metadata even when scan evidence exists', () => {
  const result = runValidator((fixture) => {
    fixture.omitTrivyDatabaseMetadata = true;
    fixture.result.scanner.vulnerabilityDatabase = null;
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Trivy vulnerability database metadata is missing or invalid/i);
});

test('rejects vulnerability database metadata published after the scan', () => {
  const result = runValidator((fixture) => {
    fixture.trivyDatabaseMetadata = {
      Version: 2,
      UpdatedAt: '2026-11-29T00:00:00Z',
      NextUpdate: '2026-11-30T00:00:00Z',
      DownloadedAt: '2026-11-29T00:01:00Z',
    };
    fixture.result.scanner.vulnerabilityDatabase = databaseEvidence(fixture.trivyDatabaseMetadata);
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /vulnerability database was not current at scan time/i);
});

test('requires RFC 3339 timestamps for database and scan metadata', () => {
  const invalidDatabaseTimestamp = runValidator((fixture) => {
    fixture.trivyDatabaseMetadata.UpdatedAt = '1';
    fixture.result.scanner.vulnerabilityDatabase = databaseEvidence(fixture.trivyDatabaseMetadata);
  });
  assert.notEqual(invalidDatabaseTimestamp.status, 0);
  assert.match(invalidDatabaseTimestamp.stderr, /no valid updatedAt timestamp/i);

  const invalidScanTimestamp = runValidator((fixture) => { fixture.trivy.CreatedAt = '1'; });
  assert.notEqual(invalidScanTimestamp.status, 0);
  assert.match(invalidScanTimestamp.stderr, /no valid CreatedAt timestamp/i);
});

test('requires a SHA-256 identity for each Trivy database used by the scan', () => {
  const result = runValidator((fixture) => {
    fixture.result.scanner.vulnerabilityDatabase.databaseSha256 = 'not-a-hash';
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /vulnerability database provenance does not match/i);
});

test('requires Java database metadata when Trivy reports Java packages', () => {
  const result = runValidator((fixture) => {
    fixture.omitTrivyJavaDatabaseMetadata = true;
    fixture.result.scanner.javaDatabase = null;
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Java package scan has no valid Trivy Java database metadata/i);
});

test('rejects a cancelled source job even when evidence files exist', () => {
  const result = runValidator((fixture) => { fixture.jobResults = { backend: 'cancelled' }; });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /status cancelled/i);
});

test('rejects registry evidence from another repository', () => {
  const result = runValidator((fixture) => {
    useRegistryImage(fixture, true);
    fixture.registryIdentity.repository = 'registry.example/other/image:1';
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /another repository or platform/i);
});

test('rejects a wrong registry source manifest digest', () => {
  const result = runValidator((fixture) => {
    useRegistryImage(fixture, true);
    fixture.inventory.expectedArtifacts[0].imageRef = `registry.example/security/image:1@${platformManifestDigest}`;
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /raw manifest hash does not match/i);
});

test('rejects a wrong registry platform manifest digest', () => {
  const result = runValidator((fixture) => {
    useRegistryImage(fixture, true);
    fixture.registryIdentity.platformManifestDigest = platformManifestDigest;
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /platform raw manifest hash does not match/i);
});

test('rejects a wrong registry platform config', () => {
  const result = runValidator((fixture) => {
    useRegistryImage(fixture, true);
    fixture.registryIdentity.platformConfigDigest = platformManifestDigest;
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Docker Engine config does not match|identity verification failed/i);
});

test('independently counts Ryuk Go findings and rejects a replaced supplementary artifact', () => {
  const result = runValidator((fixture, artifactDirectory) => {
    useRegistryImage(fixture);
    const expected = fixture.inventory.expectedArtifacts[0];
    expected.logicalName = 'testcontainers-ryuk';
    expected.expectedScanCategories = ['lang-pkgs'];
    const binarySha256 = 'f'.repeat(64);
    const purl = 'pkg:golang/stdlib@1.23.12';
    fixture.rawSbom.components = [
      { type: 'file', name: '/bin/ryuk', 'bom-ref': 'ryuk-binary', hashes: [{ alg: 'SHA-256', content: binarySha256 }] },
      {
        type: 'library', name: 'stdlib', version: '1.23.12', 'bom-ref': purl, purl,
        properties: [{ name: 'syft:location:0:path', value: '/bin/ryuk' }],
      },
    ];
    fixture.boundSbom = structuredClone(fixture.rawSbom);
    fixture.boundSbom.metadata.properties.push(...derivedIdentityProperties(fixture.evidence));
    delete fixture.trivy.Results;
    delete fixture.trivy.Metadata.OS;
    fixture.ryukGoScan = {
      schemaVersion: 1, binaryPath: '/bin/ryuk', binarySha256,
      vulnerabilityDatabaseSha256: fixture.result.scanner.vulnerabilityDatabase.databaseSha256,
      report: {
        SchemaVersion: fixture.trivy.SchemaVersion, Trivy: fixture.trivy.Trivy, CreatedAt: fixture.trivy.CreatedAt,
        ArtifactName: 'image.cdx.raw.json', ArtifactType: 'cyclonedx',
        Results: [{
          Target: '', Class: 'lang-pkgs', Type: 'gobinary',
          Packages: [{ Name: 'stdlib', Version: '1.23.12', Identifier: { PURL: purl } }],
          Vulnerabilities: [{ VulnerabilityID: 'TEST-HIGH', PkgName: 'stdlib', InstalledVersion: '1.23.12', Severity: 'HIGH' }],
        }],
      },
    };
    fixture.policyDecisionMutation = () => {
      writeFileSync(join(artifactDirectory, 'ryuk-go-scan.json'), `${JSON.stringify({ ...fixture.ryukGoScan, binarySha256: '0'.repeat(64) })}\n`);
    };
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Ryuk binary SHA-256 disagrees/i);
  assert.equal(JSON.parse(result.summary).artifacts[0].severityCounts.HIGH, 1);
});

test('rejects a result that drops an independently recorded evidence hash', () => {
  const result = runValidator((fixture) => {
    fixture.resultHashMutation = (hashes) => ({ ...hashes, evidence: '0'.repeat(64) });
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SHA-256 evidence for evidence is missing or incorrect/i);
});
