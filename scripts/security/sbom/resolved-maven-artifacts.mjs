#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { parseTrivyTimestamp } from '../evidence/trivy-database-metadata.mjs';
import { mavenCoordinateFromPurl } from './maven-sbom-inventory.mjs';

const lock = JSON.parse(readFileSync(new URL('./resolved-maven-artifact-lock.json', import.meta.url), 'utf8'));
export const exactMavenSbomFile = 'resolved-maven-exact.cdx.json';
export const exactMavenReportFile = 'resolved-maven-exact.trivy.json';

export function exactMavenSbom(repository) {
  const components = lock.map(({ group, name, version, classifier, sha256 }) => {
    const purl = `pkg:maven/${group}/${name}@${version}${classifier ? '?classifier=' + classifier : ''}`;
    if (repository) {
      const file = join(repository, ...group.split('.'), name, version,
        `${name}-${version}${classifier ? '-' + classifier : ''}.jar`);
      const content = createHash('sha256').update(readFileSync(file)).digest('hex');
      if (content !== sha256) throw new Error(`The resolved Maven JAR has an incorrect SHA-256: ${file}`);
    }
    return { type: 'library', group, name, version, purl, 'bom-ref': purl, hashes: [{ alg: 'SHA-256', content: sha256 }] };
  });
  return { bomFormat: 'CycloneDX', specVersion: '1.6', version: 1, components };
}

export function readExactMavenEvidence(directory) {
  const sbom = join(directory, exactMavenSbomFile);
  const report = join(directory, exactMavenReportFile);
  if (!existsSync(sbom) && !existsSync(report)) return null;
  return {
    sbom: JSON.parse(readFileSync(sbom, 'utf8').replace(/^\uFEFF/, '')),
    report: JSON.parse(readFileSync(report, 'utf8').replace(/^\uFEFF/, '')),
  };
}

export function verifyExactMavenEvidence({ sbom, report }, mavenReport, databaseMetadata) {
  if (JSON.stringify(sbom) !== JSON.stringify(exactMavenSbom())) {
    throw new Error('Supplementary Maven SBOM differs from the verified artifact coordinates and hashes.');
  }
  const database = typeof databaseMetadata === 'string' || Buffer.isBuffer(databaseMetadata)
    ? JSON.parse(databaseMetadata.toString()) : databaseMetadata;
  const started = parseTrivyTimestamp(mavenReport.CreatedAt);
  const scanned = parseTrivyTimestamp(report?.CreatedAt);
  if (report?.ArtifactType !== 'cyclonedx' || report.SchemaVersion !== 2
    || report.Trivy?.Version !== SECURITY_POLICY.tools.trivy
    || basename(report.ArtifactName ?? '') !== exactMavenSbomFile
    || !(scanned >= started && scanned <= parseTrivyTimestamp(database?.NextUpdate))
    || report.Results?.length !== 1 || report.Results[0].Class !== 'lang-pkgs' || report.Results[0].Type !== 'jar') {
    throw new Error('Supplementary Maven Trivy report does not identify a current scan of the exact CycloneDX inventory.');
  }
  const expected = new Set(sbom.components.map(({ purl }) => mavenCoordinateFromPurl(purl, 'verified Maven SBOM')));
  const packages = report.Results[0].Packages;
  const actual = new Set();
  for (const pkg of Array.isArray(packages) ? packages : []) {
    const coordinate = mavenCoordinateFromPurl(pkg.Identifier?.PURL, 'supplementary Maven Trivy report');
    const [group, name, version] = JSON.parse(coordinate);
    if (pkg.Name !== `${group}:${name}` || pkg.Version !== version || !expected.has(coordinate) || actual.has(coordinate)) {
      throw new Error('Supplementary Maven Trivy report includes an unexpected or duplicate package identity.');
    }
    actual.add(coordinate);
  }
  if (actual.size !== expected.size) throw new Error('Supplementary Maven Trivy report has incomplete verified artifact coverage.');
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [repository, output] = process.argv.slice(2);
  if (!repository || !output) throw new Error('Usage: resolved-maven-artifacts.mjs MAVEN_REPOSITORY OUTPUT_DIRECTORY');
  writeFileSync(join(output, exactMavenSbomFile), `${JSON.stringify(exactMavenSbom(repository), null, 2)}\n`);
}
