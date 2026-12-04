import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { parsePackageUrl } from './package-url.mjs';
import { parseTrivyTimestamp } from './trivy-database-metadata.mjs';

export const mongoshSource = Object.freeze(JSON.parse(readFileSync(
  new URL('../config/mongosh-source.lock.json', import.meta.url), 'utf8')));
export const mongoshSbomFile = 'mongosh-vendor.cdx.json';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sha256 = /^[a-f0-9]{64}$/;

function npmIdentity(purl) {
  const parsed = parsePackageUrl(purl);
  return parsed?.type === 'npm' && parsed.version ? JSON.stringify([parsed.segments, parsed.version]) : null;
}

export function inspectMongoshScan({ imageRef, imageId, scan, scanSha256, evidenceSha256, scanResult, imageReport, label }) {
  try {
    if (imageRef !== mongoshSource.imageRef || !/^sha256:[a-f0-9]{64}$/.test(imageId ?? '')
      || scan?.schemaVersion !== 1 || scan.imageIdDigest !== imageId
      || scan.binaryPath !== mongoshSource.binaryPath || scan.binarySha256 !== mongoshSource.binarySha256
      || scan.archiveSha256 !== mongoshSource.archiveSha256
      || !sha256.test(evidenceSha256 ?? '') || scan.imageEvidenceSha256 !== evidenceSha256
      || !sha256.test(scanSha256 ?? '') || scanSha256 !== scanResult?.artifactSha256?.mongoshScan
      || !sha256.test(scan.vulnerabilityDatabaseSha256 ?? '')
      || scan.vulnerabilityDatabaseSha256 !== scanResult?.scanner?.vulnerabilityDatabase?.databaseSha256) {
      throw new Error('MongoDB Shell scan is missing or its image, binary, database or file digest is invalid.');
    }

    const bytes = Buffer.from(scan.vendorSbomBase64 ?? '', 'base64');
    if (bytes.toString('base64') !== scan.vendorSbomBase64 || hash(bytes) !== mongoshSource.vendorSbomSha256) {
      throw new Error('MongoDB Shell vendor SBOM does not match the reviewed release bytes.');
    }
    const vendorSbom = JSON.parse(bytes.toString('utf8'));
    const report = scan.report;
    const [result] = Array.isArray(report?.Results) ? report.Results : [];
    const started = parseTrivyTimestamp(imageReport?.CreatedAt);
    const scanned = parseTrivyTimestamp(report?.CreatedAt);
    const expires = parseTrivyTimestamp(scanResult.scanner.vulnerabilityDatabase.nextUpdate);
    if (vendorSbom.bomFormat !== SECURITY_POLICY.formats.imageSbomBomFormat
      || report?.SchemaVersion !== SECURITY_POLICY.formats.trivyImageSchemaVersion || report.ArtifactType !== 'cyclonedx'
      || report.Trivy?.Version !== SECURITY_POLICY.tools.trivy
      || report.ArtifactName?.replaceAll('\\', '/').split('/').at(-1) !== mongoshSbomFile
      || !(started <= scanned && scanned < expires)
      || report.Results?.length !== 1 || result?.Class !== 'lang-pkgs' || result.Type !== 'node-pkg') {
      throw new Error('MongoDB Shell does not have a current Trivy scan of the verified vendor SBOM.');
    }

    const vendor = new Set((vendorSbom.components ?? []).map(({ purl }) => npmIdentity(purl)).filter(Boolean));
    const packages = Array.isArray(result.Packages) ? result.Packages : [];
    const scannedIdentities = new Set(packages.map((pkg) => npmIdentity(pkg?.Identifier?.PURL)));
    if (vendor.size !== mongoshSource.npmComponents || scannedIdentities.size !== vendor.size
      || packages.length !== scannedIdentities.size || ![...scannedIdentities].every((identity) => vendor.has(identity))) {
      throw new Error('MongoDB Shell Trivy package inventory differs from the verified vendor SBOM.');
    }
    return { results: [result], vendorSbom, failures: [] };
  } catch (error) {
    return { results: [], vendorSbom: null, failures: [`${label}: ${error.message}`] };
  }
}
