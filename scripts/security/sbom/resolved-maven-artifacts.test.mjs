import assert from 'node:assert/strict';
import test from 'node:test';
import { exactMavenSbom, exactMavenSbomFile, verifyExactMavenEvidence } from './resolved-maven-artifacts.mjs';
import { SECURITY_POLICY } from '../config/policy.mjs';

function scanFixture() {
  const sbom = exactMavenSbom();
  const maven = { CreatedAt: '2026-12-02T18:00:00Z' };
  const database = { NextUpdate: '2026-12-03T00:00:00Z' };
  const report = {
    SchemaVersion: 2, Trivy: { Version: SECURITY_POLICY.tools.trivy }, ArtifactType: 'cyclonedx',
    ArtifactName: `target/security/trivy/${exactMavenSbomFile}`, CreatedAt: '2026-12-02T18:01:00Z',
    Results: [{ Target: 'Java', Class: 'lang-pkgs', Type: 'jar', Packages: sbom.components.map(({ group, name, version, purl }) =>
      ({ Name: `${group}:${name}`, Version: version, Identifier: { PURL: purl } })) }],
  };
  return { evidence: { sbom, report }, maven, database };
}

test('supplementary Maven evidence binds all four exact scanned JAR identities', () => {
  const { evidence, maven, database } = scanFixture();
  assert.equal(verifyExactMavenEvidence(evidence, maven, database), evidence.report);
  assert.equal(evidence.sbom.components.length, 4);
});

for (const [label, mutate, message] of [
  ['modified JAR hash', ({ sbom }) => { sbom.components[0].hashes[0].content = '0'.repeat(64); }, /artifact coordinates and hashes/],
  ['missing Guice classifier', ({ report }) => { report.Results[0].Packages[0].Identifier.PURL = 'pkg:maven/com.google.inject/guice@5.1.0'; }, /unexpected or duplicate package/],
  ['missing JAR inventory', ({ report }) => { report.Results[0].Packages.pop(); }, /incomplete verified artifact coverage/],
  ['stale scan', ({ report }) => { report.CreatedAt = '2026-12-05T00:00:00Z'; }, /current scan/],
]) {
  test(`supplementary Maven evidence rejects ${label}`, () => {
    const { evidence, maven, database } = scanFixture();
    mutate(evidence);
    assert.throws(() => verifyExactMavenEvidence(evidence, maven, database), message);
  });
}
