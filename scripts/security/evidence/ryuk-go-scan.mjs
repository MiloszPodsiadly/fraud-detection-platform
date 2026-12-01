import { SECURITY_POLICY } from '../config/policy.mjs';
import { parsePackageUrl } from './package-url.mjs';
import { parseTrivyTimestamp } from './trivy-database-metadata.mjs';

export const RYUK_BINARY_PATH = '/bin/ryuk';
const SHA256 = /^[a-f0-9]{64}$/;

export function inspectRyukGoScan({
  scan, scanSha256, evidenceSha256, rawSbomSha256, rawSbom, scanResult, imageReport, label,
}) {
  const failures = [];
  const reject = (message) => failures.push(`${label}: ${message}`);
  const report = scan?.report;
  const results = Array.isArray(report?.Results) ? report.Results : [];
  if (!scan || scan.schemaVersion !== 1 || scan.binaryPath !== RYUK_BINARY_PATH
    || !SHA256.test(scan.binarySha256 ?? '') || !SHA256.test(evidenceSha256 ?? '')
    || !SHA256.test(rawSbomSha256 ?? '') || !SHA256.test(scan.vulnerabilityDatabaseSha256 ?? '')
    || scan.imageEvidenceSha256 !== evidenceSha256 || scan.rawSbomSha256 !== rawSbomSha256
    || scan.vulnerabilityDatabaseSha256 !== scanResult?.scanner?.vulnerabilityDatabase?.databaseSha256
    || !SHA256.test(scanSha256 ?? '') || scanSha256 !== scanResult?.artifactSha256?.ryukGoScan) {
    reject('Ryuk supplementary scan is missing or its image, SBOM, database, or file hash binding is invalid.');
  }

  const rawTime = parseTrivyTimestamp(imageReport?.CreatedAt);
  const scanTime = parseTrivyTimestamp(report?.CreatedAt);
  const nextUpdate = parseTrivyTimestamp(scanResult?.scanner?.vulnerabilityDatabase?.nextUpdate);
  if (report?.ArtifactType !== 'cyclonedx' || report?.SchemaVersion !== SECURITY_POLICY.formats.trivyImageSchemaVersion
    || report?.Trivy?.Version !== SECURITY_POLICY.tools.trivy
    || report?.ArtifactName !== SECURITY_POLICY.artifacts.imageEvidenceFiles.rawSbom
    || !(rawTime <= scanTime && scanTime < nextUpdate)
    || results.length !== 1 || results[0]?.Class !== 'lang-pkgs' || results[0]?.Type !== 'gobinary') {
    reject('Ryuk supplementary Trivy report does not identify a Go scan of the raw SBOM with a current database.');
  }

  const components = Array.isArray(rawSbom?.components) ? rawSbom.components : [];
  const files = components.filter((component) => component?.type === 'file' && component.name === RYUK_BINARY_PATH);
  const fileHashes = Array.isArray(files[0]?.hashes) ? files[0].hashes.filter((hash) => hash?.alg === 'SHA-256') : [];
  if (files.length !== 1 || fileHashes.length !== 1 || fileHashes[0]?.content !== scan?.binarySha256) {
    reject('Ryuk binary SHA-256 disagrees with the independent Syft file record.');
  }

  const packages = Array.isArray(results[0]?.Packages) ? results[0].Packages : [];
  const reported = new Set(packages.map((pkg) => pkg?.Identifier?.PURL));
  const identified = components.filter((component) => typeof component?.purl === 'string');
  const linked = identified.every((component) => parsePackageUrl(component.purl)?.type === 'golang'
    && Array.isArray(component.properties)
    && component.properties.some((property) => property?.name === 'syft:location:0:path' && property.value === RYUK_BINARY_PATH)
    && reported.has(component.purl));
  if (identified.length === 0 || !linked || reported.size !== identified.length || packages.length !== reported.size) {
    reject('Ryuk supplementary package inventory disagrees with the Go packages Syft linked to the exact binary.');
  }
  return { results, failures };
}
