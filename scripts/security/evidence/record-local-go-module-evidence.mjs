#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { sha256File } from './image-evidence-integrity.mjs';
import { localGoBinaryPath, localGoModuleScope, parseLocalGoBuildInfo, ryukBuildInfoLock } from './local-go-module-evidence.mjs';

const output = process.env.OUTPUT_DIRECTORY;
const logicalName = process.env.EXPECTED_LOGICAL_NAME;
const scope = localGoModuleScope(logicalName);
if (!output || !scope) throw new Error('Go proof requires an evidence directory and a reviewed image.');
const files = SECURITY_POLICY.artifacts.imageEvidenceFiles;
const read = (file) => JSON.parse(readFileSync(join(output, file), 'utf8'));
const image = read(files.evidence);
const rawSbom = read(files.rawSbom);
const report = read(files.trivy);
const ryukGoScan = logicalName === 'testcontainers-ryuk' ? read(files.ryukGoScan) : null;
const results = [...(report.Results ?? []), ...(ryukGoScan?.report?.Results ?? [])];
const paths = new Set(results.filter(({ Type, Packages }) => Type === 'gobinary'
  && Packages?.some(({ Version }) => Version === undefined || Version === ''))
  .map((result) => {
    const path = localGoBinaryPath(result, logicalName);
    if (!path) throw new Error('Trivy reported a local Go module in an unreviewed executable.');
    return path;
  }));
if (paths.size && !/^sha256:[a-f0-9]{64}$/.test(image.imageIdDigest ?? '')) {
  throw new Error('Verified Docker Engine image ID is required for Go executable extraction.');
}

function decodeRyuk(binary, directory, sha256) {
  const lock = ryukBuildInfoLock;
  if (image.imageRef !== lock.imageRef || image.imagePlatform !== 'linux/amd64'
    || sha256 !== lock.packedSha256 || ryukGoScan.binarySha256 !== sha256) {
    throw new Error('The extracted Ryuk executable does not match the reviewed image and supplementary scan.');
  }
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    throw new Error('The pinned Ryuk UPX decoder requires a Linux x64 analysis environment.');
  }
  const archive = join(directory, 'upx.tar.xz');
  const decoder = join(directory, 'upx');
  const decoded = join(directory, 'ryuk-decoded');
  execFileSync('curl', ['--proto', '=https', '--proto-redir', '=https', '--fail', '--location',
    '--silent', '--show-error', '--max-time', '45', '--output', archive, lock.upx.archiveUrl], { timeout: 50_000 });
  if (sha256File(archive) !== lock.upx.archiveSha256) throw new Error('The pinned UPX archive SHA-256 does not match.');
  execFileSync('tar', ['-xJf', archive, '-C', directory, '--strip-components=1',
    `upx-${lock.upx.version}-amd64_linux/upx`], { timeout: 15_000 });
  if (!lstatSync(decoder).isFile() || sha256File(decoder) !== lock.upx.binarySha256) {
    throw new Error('The pinned UPX decoder SHA-256 does not match.');
  }
  execFileSync(decoder, ['-d', '--no-backup', '-o', decoded, binary], {
    env: { ...process.env, UPX: '' }, timeout: 15_000,
  });
  const decodedFile = lstatSync(decoded);
  if (sha256File(binary) !== sha256 || !decodedFile.isFile() || decodedFile.size !== lock.decodedSize
    || sha256File(decoded) !== lock.decodedSha256) {
    throw new Error('UPX output or the original Ryuk binary did not match the reviewed SHA-256.');
  }
  return {
    decoded,
    transformation: {
      kind: 'upx', decoderVersion: lock.upx.version, decoderSha256: lock.upx.binarySha256,
      decodedSha256: lock.decodedSha256, upstreamReleaseRevision: lock.upstreamReleaseRevision,
    },
  };
}

if (paths.size) {
  const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
  const directory = mkdtempSync(join(tmpdir(), 'fdp-go-evidence-'));
  const binaries = [];
  let container;
  try {
    container = docker('create', '--platform', image.imagePlatform, image.imageIdDigest);
    if (docker('container', 'inspect', '--format', '{{.Image}}', container) !== image.imageIdDigest) {
      throw new Error('Go executable extraction selected a different image.');
    }
    for (const path of paths) {
      const binary = join(directory, 'executable');
      docker('cp', `${container}:${path}`, binary);
      const sha256 = sha256File(binary);
      const linked = rawSbom.components?.some(({ type, name, hashes }) => type === 'file' && name === path
        && hashes?.some(({ alg, content }) => alg === 'SHA-256' && content === sha256));
      if (!linked) throw new Error(`Syft does not independently identify executable ${path} by hash.`);
      const { decoded, transformation } = ryukGoScan ? decodeRyuk(binary, directory, sha256) : { decoded: binary };
      const buildInfo = execFileSync('go', ['version', '-m', decoded], {
        env: { ...process.env, GOTOOLCHAIN: 'local', GOENV: 'off' },
        encoding: 'utf8', timeout: 15_000,
      });
      parseLocalGoBuildInfo(buildInfo, scope.main);
      binaries.push({ path, sha256, buildInfo, ...(transformation && { transformation }) });
    }
    const evidence = {
      schemaVersion: 1, logicalName, imageIdDigest: image.imageIdDigest,
      imageEvidenceSha256: sha256File(join(output, files.evidence)),
      rawSbomSha256: sha256File(join(output, files.rawSbom)),
      binaries,
    };
    writeFileSync(join(output, files.localGoModules), `${JSON.stringify(evidence, null, 2)}\n`);
  } finally {
    if (container) docker('rm', container);
    rmSync(directory, { recursive: true, force: true });
  }
}
