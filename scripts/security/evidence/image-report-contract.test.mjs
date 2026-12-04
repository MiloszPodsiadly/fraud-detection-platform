import assert from 'node:assert/strict';
import test from 'node:test';
import { imageSbomIdentityBindings } from './image-sbom-identity.mjs';
import { inspectTrivyImageEvidence, verifyRawBoundImageSbom } from './image-report-contract.mjs';
import { parsePackageUrl } from './package-url.mjs';
import { resolveImageScanContract } from './image-scan-contract.mjs';
import { osPackageResults } from './trivy-package-identity.test-support.mjs';

const contract = resolveImageScanContract({ logicalName: 'alert-service', source: 'buildx' });
const mavenPurl = 'pkg:maven/example/alert-service@1.0.0';

function trivyResults() {
  return [
    structuredClone(osPackageResults[0]),
    { Target: 'app.jar', Class: 'lang-pkgs', Type: 'jar', Packages: [
      { Name: 'example:alert-service', Version: '1.0.0', Identifier: { PURL: mavenPurl } },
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

test('validates Trivy packages with the original Debian, Ubuntu, RPM and APK version encodings', () => {
  const report = inspectTrivyImageEvidence({ results: osPackageResults });
  assert.deepEqual(report.failures, []);
  assert.equal(report.packageCount, 5);
});

test('checks release, epoch, architecture, name and distro against the OS package identity', () => {
  for (const [field, value, diagnostic] of [
    ['Release', '0+deb13u2', /version does not match/i],
    ['Epoch', 2, /epoch does not match/i],
    ['Epoch', '1', /malformed package identity/i],
    ['Arch', 'arm64', /architecture does not match/i],
    ['Name', 'other', /name or namespace does not match/i],
  ]) {
    const result = structuredClone(osPackageResults[0]);
    result.Packages[0][field] = value;
    const inspected = inspectTrivyImageEvidence({ results: [result] });
    assert.equal(inspected.packageCount, 0);
    assert.match(inspected.failures.join('\n'), diagnostic);
  }

  for (const [from, to, diagnostic] of [
    ['pkg:deb/', 'pkg:rpm/', /type inconsistent/i],
    ['/debian/', '/ubuntu/', /name or namespace does not match/i],
    ['arch=amd64&', '', /architecture does not match/i],
    ['&epoch=1', '', /epoch does not match/i],
    ['&epoch=1', '&epoch=01', /epoch does not match/i],
    ['&distro=debian-13.8', '', /distribution qualifier/i],
  ]) {
    const result = structuredClone(osPackageResults[0]);
    const identifier = result.Packages[0].Identifier;
    identifier.PURL = identifier.PURL.replace(from, to);
    assert.match(inspectTrivyImageEvidence({ results: [result] }).failures.join('\n'), diagnostic);
  }
});

test('accepts distro versions with tilde, percent and multiple hyphens without applying semver rules', () => {
  const result = structuredClone(osPackageResults[0]);
  const pkg = result.Packages[0];
  pkg.Version = '2.41.5~rc-1';
  pkg.Release = '0+deb13-test%2';
  pkg.Identifier.PURL = 'pkg:deb/debian/bsdutils@2.41.5~rc-1-0%2Bdeb13-test%252?arch=amd64&distro=debian-13.8&epoch=1';
  assert.deepEqual(inspectTrivyImageEvidence({ results: [result] }).failures, []);
});

test('accepts versioned Go, npm and PyPI identities with the names emitted by Trivy', () => {
  const results = [
    ['gobinary', 'github.com/Example/mod', 'v0.0.0-20251121103000-aabbccddeeff', 'pkg:golang/github.com/example/mod'],
    ['node-pkg', '@scope/example', '1.2.3', 'pkg:npm/%40scope/example'],
    ['python-pkg', 'Example_Pkg', '1.2.3', 'pkg:pypi/example-pkg'],
  ].map(([Type, Name, Version, purl]) => ({
    Target: Type, Class: 'lang-pkgs', Type,
    Packages: [{ Name, Version, Identifier: { PURL: `${purl}@${Version}` } }],
  }));
  assert.deepEqual(inspectTrivyImageEvidence({ results }).failures, []);
  results[0].Packages[0].Identifier.PURL = 'pkg:golang/github.com/example/mod';
  assert.match(inspectTrivyImageEvidence({ results }).failures.join('\n'), /version does not match/i);
});

test('keeps blocking findings countable when result type or package identity is invalid', () => {
  const trivyResult = structuredClone(osPackageResults[0]);
  trivyResult.Vulnerabilities = [{
    VulnerabilityID: 'TEST-HIGH', PkgName: 'bsdutils', InstalledVersion: '1:2.41.5-0+deb13u1', Severity: 'HIGH',
  }];
  for (const makeInvalid of [
    (result) => { result.Type = 'jar'; },
    (result) => { result.Class = 'lang-pkgs'; result.Type = 1; },
    (result) => { result.Packages[0].Identifier.PURL = 'pkg:deb/debian/bsdutils'; },
  ]) {
    const result = structuredClone(trivyResult);
    makeInvalid(result);
    const inspected = inspectTrivyImageEvidence({ results: [result] });
    assert.ok(inspected.failures.length > 0);
    assert.equal(inspected.packageCount, 0);
    assert.equal(inspected.blockingCounts.HIGH, 1);
  }
});

test('parses valid scoped and qualified PURLs while rejecting malformed structure and escapes', () => {
  assert.deepEqual(parsePackageUrl('pkg:npm/%40angular/animation@12.3.1'), {
    type: 'npm', segments: ['@angular', 'animation'], version: '12.3.1', qualifiers: {},
  });
  assert.equal(parsePackageUrl('pkg:apk/alpine/busybox@1.36.1-r29?arch=x86_64&distro=alpine-3.24.4')?.type, 'apk');
  assert.equal(parsePackageUrl('pkg:maven/%ZZ/alert-service@1.0.0'), null);
  assert.equal(parsePackageUrl('pkg:maven/example/alert-service@1.0.0?'), null);
  assert.equal(parsePackageUrl('pkg:maven/example/alert-service@1.0.0?arch=x86_64&arch=arm64'), null);
  assert.equal(parsePackageUrl('pkg:maven/example/alert-service@1.0.0?Arch=x86_64&arch=arm64'), null);
  assert.equal(parsePackageUrl('pkg:maven/example/alert-service@1.0.0?arch='), null);
  assert.equal(parsePackageUrl('pkg:maven/%2e%2e/alert-service@1.0.0'), null);
  assert.equal(parsePackageUrl('pkg:maven/example%2fother/alert-service@1.0.0'), null);
  assert.equal(parsePackageUrl('pkg:maven/example/alert-service@1.0.0#src/%2e%2e'), null);
  assert.equal(parsePackageUrl('pkg:maven/example/alert-service%00@1.0.0'), null);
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
