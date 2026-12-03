import assert from 'node:assert/strict';
import test from 'node:test';
import { ryukBuildInfoLock, verifyLocalGoModules } from './local-go-module-evidence.mjs';
import { validateTrivyPackageIdentity } from './trivy-package-identity.mjs';

for (const [logicalName, main, binary, target, dependency] of [
  ['grafana', 'github.com/grafana/grafana', '/usr/share/grafana/bin/grafana', 'usr/share/grafana/bin/grafana', 'apps/advisor'],
  ['ollama-opt-in', 'github.com/ollama/ollama', '/usr/bin/ollama', 'usr/bin/ollama'],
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

test('packed Ryuk only permits the exact reviewed main module and transformation', () => {
  const lock = ryukBuildInfoLock;
  const imageId = lock.imageRef.split('@')[1];
  const imageEvidenceSha256 = 'b'.repeat(64);
  const rawSbomSha256 = 'c'.repeat(64);
  const binary = {
    path: '/bin/ryuk',
    sha256: lock.packedSha256,
    buildInfo: `decoded: ${lock.compiler}\n\tmod\t${lock.mainModule}\t(devel)`,
    transformation: {
      kind: 'upx',
      decoderVersion: lock.upx.version,
      decoderSha256: lock.upx.binarySha256,
      decodedSha256: lock.decodedSha256,
      upstreamReleaseRevision: lock.upstreamReleaseRevision,
    },
  };
  const evidence = {
    schemaVersion: 1, logicalName: 'testcontainers-ryuk', imageIdDigest: imageId,
    imageEvidenceSha256, rawSbomSha256, binaries: [binary],
  };
  const purl = `pkg:golang/${lock.mainModule}`;
  const rawSbom = { components: [
    { type: 'file', name: binary.path, hashes: [{ alg: 'SHA-256', content: binary.sha256 }] },
    { type: 'library', version: 'UNKNOWN', purl, properties: [
      { name: 'syft:location:0:path', value: binary.path },
      { name: 'syft:package:foundBy', value: 'go-module-binary-cataloger' },
      { name: 'syft:metadata:mainModule', value: lock.mainModule },
      { name: 'syft:metadata:goCompiledVersion', value: lock.compiler },
    ] },
  ] };
  const args = {
    evidence, logicalName: evidence.logicalName, imageId, imageRef: lock.imageRef,
    imageEvidenceSha256, rawSbomSha256, rawSbom,
    ryukGoScan: { binaryPath: binary.path, binarySha256: binary.sha256 },
  };
  const result = { Class: 'lang-pkgs', Type: 'gobinary', Target: '' };
  const permits = verifyLocalGoModules(args);
  assert.equal(validateTrivyPackageIdentity({ Name: lock.mainModule, Identifier: { PURL: purl } }, result, 'golang', permits), 'golang');
  assert.ok(permits.permitsComponent(rawSbom.components[1]));
  assert.throws(() => validateTrivyPackageIdentity({
    Name: 'github.com/example/external', Identifier: { PURL: 'pkg:golang/github.com/example/external' },
  }, result, 'golang', permits), /no valid version/);

  const changedHash = 'f'.repeat(64);
  const cases = [
    ['image ID', (input) => { input.imageId = `sha256:${changedHash}`; }, /exact image/],
    ['image reference', (input) => { input.imageRef = lock.imageRef.replace(imageId, `sha256:${changedHash}`); }, /reviewed image/],
    ['binary path', (input) => { input.evidence.binaries[0].path = '/usr/bin/ryuk'; }, /unexpected executable/],
    ['binary hash', (input) => {
      input.evidence.binaries[0].sha256 = changedHash;
      input.rawSbom.components[0].hashes[0].content = changedHash;
      input.ryukGoScan.binarySha256 = changedHash;
    }, /reviewed image/],
    ['missing file', (input) => { input.rawSbom.components.shift(); }, /SHA-256 disagrees/],
    ['duplicate file', (input) => { input.rawSbom.components.push(input.rawSbom.components[0]); }, /SHA-256 disagrees/],
    ['SBOM hash', (input) => { input.rawSbomSha256 = changedHash; }, /exact image/],
    ['decoded module', (input) => { input.evidence.binaries[0].buildInfo = binary.buildInfo.replace(lock.mainModule, 'example.org/other'); }, /unexpected main module/],
    ['versioned main', (input) => { input.rawSbom.components[1].purl += '@v0.14.0'; }, /Syft identity/],
    ['wrong module type', (input) => { input.rawSbom.components[1].type = 'application'; }, /Syft identity/],
    ['duplicate main', (input) => { input.rawSbom.components.push(input.rawSbom.components[1]); }, /Syft identity/],
    ['wrong compiler', (input) => { input.evidence.binaries[0].buildInfo = binary.buildInfo.replace(lock.compiler, 'go1.27.4'); }, /Syft identity/],
    ['missing transform', (input) => { delete input.evidence.binaries[0].transformation; }, /UPX transformation/],
    ['wrong decoder', (input) => { input.evidence.binaries[0].transformation.decoderSha256 = changedHash; }, /UPX transformation/],
    ['wrong decoded bytes', (input) => { input.evidence.binaries[0].transformation.decodedSha256 = changedHash; }, /UPX transformation/],
    ['missing supplemental scan', (input) => { delete input.ryukGoScan; }, /verified supplementary scan/],
    ['wrong supplemental SHA', (input) => { input.ryukGoScan.binarySha256 = changedHash; }, /verified supplementary scan/],
  ];
  for (const [label, change, error] of cases) {
    const changed = structuredClone(args);
    change(changed);
    assert.throws(() => verifyLocalGoModules(changed), error, label);
  }
});
