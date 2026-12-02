import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyLocalGoModules } from './local-go-module-evidence.mjs';
import { validateTrivyPackageIdentity } from './trivy-package-identity.mjs';

for (const [logicalName, main, binary, target, dependency] of [
  ['grafana', 'github.com/grafana/grafana', '/usr/share/grafana/bin/grafana', 'usr/share/grafana/bin/grafana', 'apps/advisor'],
  ['ollama-opt-in', 'github.com/ollama/ollama', '/usr/bin/ollama', 'usr/bin/ollama'],
  ['testcontainers-ryuk', 'github.com/testcontainers/moby-ryuk', '/bin/ryuk', ''],
]) {
  test(`${logicalName} permits only image-bound local Go modules`, () => {
    const name = dependency ? `${main}/${dependency}` : main;
    const imageId = 'sha256:' + 'a'.repeat(64);
    const imageEvidenceSha256 = 'b'.repeat(64);
    const rawSbomSha256 = 'c'.repeat(64);
    const sha256 = 'd'.repeat(64);
    const purl = `pkg:golang/${name}`;
    const rawSbom = { components: [
      { type: 'file', name: binary, hashes: [{ alg: 'SHA-256', content: sha256 }] },
      { type: 'library', name, purl, properties: [{ name: 'syft:location:0:path', value: binary }] },
    ] };
    const buildInfo = [
      'binary: go1.27.4', `\tmod\t${main}\t(devel)`,
      ...(dependency ? [`\tdep\t${name}\t(devel)\t`] : []),
      '\tbuild\tvcs.revision=' + 'f'.repeat(40), '\tbuild\tvcs.modified=false',
    ].join('\n');
    const evidence = { schemaVersion: 1, logicalName, imageIdDigest: imageId, imageEvidenceSha256, rawSbomSha256,
      binaries: [{ path: binary, sha256, buildInfo }] };
    const args = { evidence, logicalName, imageId, imageEvidenceSha256, rawSbomSha256, rawSbom };
    const result = { Class: 'lang-pkgs', Type: 'gobinary', Target: target };
    const pkg = { Name: name, Identifier: { PURL: purl } };
    assert.equal(validateTrivyPackageIdentity(pkg, result, 'golang', verifyLocalGoModules(args)), 'golang');
    assert.throws(() => validateTrivyPackageIdentity(pkg, result, 'golang'), /no valid version/);
    assert.throws(() => validateTrivyPackageIdentity({ ...pkg, Name: 'github.com/example/unknown' },
      result, 'golang', verifyLocalGoModules(args)), /no valid version/);
    assert.throws(() => verifyLocalGoModules({ ...args, imageId: 'sha256:' + 'e'.repeat(64) }), /exact image/);
    assert.throws(() => verifyLocalGoModules({ ...args, evidence: { ...evidence, binaries: [
      { path: binary, sha256: 'e'.repeat(64), buildInfo },
    ] } }), /SHA-256 disagrees/);
    assert.throws(() => verifyLocalGoModules({ ...args, evidence: { ...evidence, binaries: [
      { path: binary, sha256, buildInfo: buildInfo.replace(main, 'github.com/example/forged') },
    ] } }), /unexpected main module/);
  });
}
