#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { sha256File } from './image-evidence-integrity.mjs';
import { localGoBinaryPath, localGoModuleScope, parseLocalGoBuildInfo } from './local-go-module-evidence.mjs';

const output = process.env.OUTPUT_DIRECTORY;
const logicalName = process.env.EXPECTED_LOGICAL_NAME;
const scope = localGoModuleScope(logicalName);
if (!output || !scope) throw new Error('Go proof requires an evidence directory and a reviewed image.');
const files = SECURITY_POLICY.artifacts.imageEvidenceFiles;
const read = (file) => JSON.parse(readFileSync(join(output, file), 'utf8'));
const image = read(files.evidence);
const rawSbom = read(files.rawSbom);
const report = read(files.trivy);
const supplementary = logicalName === 'testcontainers-ryuk' ? read(files.ryukGoScan).report : null;
const results = [...(report.Results ?? []), ...(supplementary?.Results ?? [])];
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
      const buildInfo = execFileSync('go', ['version', '-m', binary], {
        env: { ...process.env, GOTOOLCHAIN: 'local', GOENV: 'off' },
        encoding: 'utf8',
      });
      parseLocalGoBuildInfo(buildInfo, scope.main);
      binaries.push({ path, sha256, buildInfo });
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
