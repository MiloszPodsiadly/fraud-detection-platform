import assert from 'node:assert/strict';
import test from 'node:test';
import { imageSbomIdentityBindings } from './image-sbom-identity.mjs';
import { inspectTrivyImageEvidence, verifyRawBoundImageSbom } from './image-report-contract.mjs';
import { parsePackageUrl } from './package-url.mjs';
import { resolveImageScanContract } from './image-scan-contract.mjs';

const contract = resolveImageScanContract({ logicalName: 'alert-service', source: 'buildx' });
const mavenPurl = 'pkg:maven/example/alert-service@1.0.0';

function trivyResults() {
  return [
    { Target: 'rootfs', Class: 'os-pkgs', Type: 'debian', Packages: [{ Name: 'base', Version: '1.0' }], Vulnerabilities: [] },
    { Target: 'app.jar', Class: 'lang-pkgs', Type: 'jar', Packages: [
      { Name: 'alert-service', Version: '1.0.0', Identifier: { PURL: mavenPurl } },
    ], Vulnerabilities: [] },
  ];
}

function rawSbom() {
  return { components: [{ type: 'library', name: 'alert-service', version: '1.0.0', purl: mavenPurl }] };
}

function sbomEvidence() {
  const imageIdDigest = `sha256:${'a'.repeat(64)}`;
  return {
    imageRef: 'fdp-local/alert-service:test', imageIdDigest, dockerImageIdKind: 'config-digest',
    dockerEngineConfigDigest: imageIdDigest, dockerEngineDescriptorDigest: null,
    dockerEngineDescriptorConfigDigest: null, scannedImageDigest: imageIdDigest,
    imagePlatform: 'linux/amd64', testedGitSha: 'b'.repeat(40),
    sourceManifestMediaType: null, sourceManifestContentDigest: null,
    sourceImageDigest: null, platformManifestDigest: null, platformManifestContentDigest: null,
    platformConfigDigest: null, buildxOciArchiveSha256: null,
  };
}

test('resolves scan categories and ecosystems from the authoritative image inventory', () => {
  assert.deepEqual(contract.expectedScanCategories, ['os-pkgs', 'lang-pkgs']);
  assert.deepEqual(contract.expectedPackageEcosystems, ['maven']);
  assert.throws(() => resolveImageScanContract({ logicalName: 'alert-service', source: 'registry' }), /authoritative inventory/i);
  assert.throws(() => resolveImageScanContract({ logicalName: 'unknown-image', source: 'buildx' }), /authoritative inventory/i);
});

test('validates package identity, expected categories, ecosystems, and vulnerability counts', () => {
  const results = trivyResults();
  results[1].Vulnerabilities = [{
    VulnerabilityID: 'TEST-HIGH', PkgName: 'alert-service', InstalledVersion: '1.0.0', Severity: 'HIGH',
  }];
  const inspected = inspectTrivyImageEvidence({ results, rawSbom: rawSbom(), contract, description: 'fixture' });
  assert.deepEqual(inspected.failures, []);
  assert.equal(inspected.packageCount, 2);
  assert.equal(inspected.severityCounts.HIGH, 1);
  assert.equal(inspected.blockingCounts.HIGH, 1);
});

test('rejects versionless external packages and malformed PURLs', () => {
  const versionless = trivyResults();
  delete versionless[1].Packages[0].Version;
  assert.match(inspectTrivyImageEvidence({ results: versionless, rawSbom: rawSbom(), contract }).failures.join('\n'),
    /malformed package identity/i);

  const malformedPurl = trivyResults();
  malformedPurl[1].Packages[0].Identifier.PURL = 'pkg:maven/%ZZ/alert-service@1.0.0';
  assert.match(inspectTrivyImageEvidence({ results: malformedPurl, rawSbom: rawSbom(), contract }).failures.join('\n'),
    /invalid package URL/i);
});

test('parses valid scoped and qualified PURLs while rejecting malformed structure and escapes', () => {
  assert.deepEqual(parsePackageUrl('pkg:npm/%40angular/animation@12.3.1'), {
    type: 'npm', segments: ['@angular', 'animation'], version: '12.3.1', qualifiers: {},
  });
  assert.equal(parsePackageUrl('pkg:apk/alpine/busybox@1.36.1-r29?arch=x86_64&distro=alpine-3.24.4')?.type, 'apk');
  assert.equal(parsePackageUrl('pkg:maven/%ZZ/alert-service@1.0.0'), null);
  assert.equal(parsePackageUrl('pkg:maven/example/alert-service@1.0.0?'), null);
  assert.equal(parsePackageUrl('pkg:maven/example/alert-service@1.0.0?arch=x86_64&arch=arm64'), null);
});

test('verifies raw and bound SBOM equality outside derived image identity properties', () => {
  const evidence = sbomEvidence();
  const raw = { metadata: { properties: [] }, components: rawSbom().components };
  const bound = structuredClone(raw);
  bound.metadata.properties.push(...[...imageSbomIdentityBindings(evidence)].map(([name, value]) => ({ name, value })));
  assert.deepEqual(verifyRawBoundImageSbom(raw, bound, evidence), []);

  bound.components[0].version = '9.9.9';
  const failures = verifyRawBoundImageSbom(raw, bound, evidence);
  assert.match(failures.join('\n'), /changed raw Syft SBOM evidence/i);
});

test('rejects malformed SBOM metadata properties without throwing', () => {
  const evidence = sbomEvidence();
  const raw = { metadata: { properties: 'forged' }, components: rawSbom().components };
  const bound = { metadata: { properties: [] }, components: rawSbom().components };
  assert.match(verifyRawBoundImageSbom(raw, bound, evidence).join('\n'), /raw SBOM metadata properties are malformed/i);

  const malformedProperty = {
    metadata: { properties: [{ name: 'provenance' }] },
    components: rawSbom().components,
  };
  assert.match(verifyRawBoundImageSbom(malformedProperty, bound, evidence).join('\n'), /metadata property 0 is malformed/i);
});
