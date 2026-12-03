import { ALL_SEVERITIES, BLOCKING_SEVERITIES, validateTrivyVulnerabilityRecord } from '../scanners/trivy-vulnerability-report.mjs';
import { imageSbomIdentityBindings, isImageSbomIdentityProperty } from './image-sbom-identity.mjs';
import { parsePackageUrl } from './package-url.mjs';
import { inspectRyukGoScan } from './ryuk-go-scan.mjs';
import { trivyResultPackageType, validateTrivyPackageIdentity } from './trivy-package-identity.mjs';
import { verifyLocalGoModules } from './local-go-module-evidence.mjs';
import { inspectMongoshScan } from './mongosh-scan.mjs';

export function hasExpectedTrivyImageResults(report, contract) {
  if (contract?.ryukImageRef && report && report.Results === undefined) return true;
  return Array.isArray(report?.Results) && (report.Results.length > 0 || Boolean(contract?.ryukImageRef));
}

export function inspectImageScanReports({
  imageReport, imageRef, rawSbom, contract, description,
  ryukGoScan, ryukGoScanSha256, evidenceSha256, rawSbomSha256, scanResult,
  localGoModules, localGoModulesSha256, imageId,
  mongoshScan, mongoshScanSha256,
}) {
  const supplementary = contract?.ryukImageRef ? inspectRyukGoScan({
    scan: ryukGoScan, scanSha256: ryukGoScanSha256, evidenceSha256, rawSbomSha256, rawSbom, scanResult,
    imageReport, label: description,
  }) : null;
  const shell = contract?.mongoshImageRef ? inspectMongoshScan({
    imageRef, imageId, scan: mongoshScan, scanSha256: mongoshScanSha256, evidenceSha256, scanResult, imageReport, label: description,
  }) : null;
  const failures = [...(supplementary?.failures ?? []), ...(shell?.failures ?? [])];
  let verifiedLocalGoModule;
  if (localGoModules || scanResult?.artifactSha256?.localGoModules) {
    try {
      if (!localGoModulesSha256 || localGoModulesSha256 !== scanResult?.artifactSha256?.localGoModules) {
        throw new Error('Go local-module evidence file hash does not match the scan result.');
      }
      verifiedLocalGoModule = verifyLocalGoModules({ evidence: localGoModules, logicalName: contract?.logicalName,
        imageId, imageRef, imageEvidenceSha256: evidenceSha256, rawSbomSha256, rawSbom,
        ryukGoScan: supplementary?.failures.length === 0 ? ryukGoScan : null });
    } catch (error) {
      failures.push(`${description}: ${error.message}`);
    }
  }
  const results = supplementary || shell
    ? [...(Array.isArray(imageReport?.Results) ? imageReport.Results : []), ...(supplementary?.results ?? []), ...(shell?.results ?? [])]
    : imageReport?.Results;
  const inspected = inspectTrivyImageEvidence({
    results, rawSbom, contract, description, verifiedLocalGoModule, vendorSbom: shell?.vendorSbom,
    // Trivy leaves the target blank when reading the Go inventory from CycloneDX.
    untargetedResult: supplementary?.failures.length === 0 ? supplementary.results[0] : null,
  });
  inspected.permitsLocalGoComponent = verifiedLocalGoModule?.permitsComponent;
  inspected.failures.push(...failures);
  if (contract?.standalonePrometheus && (imageRef !== contract.standalonePrometheus
    || imageReport?.Results?.some(({ Class, Packages }) => Class === 'os-pkgs' && Packages?.length)
    || rawSbom?.components?.some(({ purl }) => ['apk', 'deb', 'rpm'].includes(parsePackageUrl(purl)?.type)))) {
    inspected.failures.push(`${description}: Prometheus evidence contradicts the independently reviewed standalone image inventory.`);
  }
  if (supplementary && (imageRef !== contract.ryukImageRef || imageReport?.Metadata?.OS?.Family)) {
    inspected.failures.push(`${description}: Ryuk supplemental coverage requires the reviewed scratch image.`);
  }
  return inspected;
}

export function inspectTrivyImageEvidence({ results, rawSbom, contract, description = 'image', untargetedResult, verifiedLocalGoModule, vendorSbom }) {
  const failures = [];
  const severityCounts = Object.fromEntries(ALL_SEVERITIES.map((severity) => [severity, 0]));
  const blockingCounts = Object.fromEntries(BLOCKING_SEVERITIES.map((severity) => [severity, 0]));
  const ecosystemEvidence = new Set();
  const categories = new Set();
  let packageCount = 0;
  let javaPackagesPresent = false;

  if (!Array.isArray(results) || results.length === 0) {
    failures.push(`${description}: Trivy Results is empty, missing, or invalid.`);
    return { failures, severityCounts, blockingCounts, packageCount, javaPackagesPresent };
  }

  for (const [resultIndex, result] of results.entries()) {
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      failures.push(`${description}: Trivy contains malformed scan result ${resultIndex}.`);
      continue;
    }
    const purlType = trivyResultPackageType(result);
    const validTarget = typeof result.Target === 'string'
      && (result.Target.trim().length > 0 || (result === untargetedResult && result.Target === ''));
    if (!purlType || !validTarget || (result.Vulnerabilities !== undefined && !Array.isArray(result.Vulnerabilities))) {
      failures.push(`${description}: Trivy contains malformed scan result ${resultIndex}.`);
    }
    if (!Array.isArray(result.Packages)) {
      failures.push(`${description}: Trivy package inventory is missing in result ${resultIndex}.`);
    }
    const packages = Array.isArray(result.Packages) ? result.Packages : [];
    if (purlType === 'maven' && packages.length > 0) {
      javaPackagesPresent = true;
    }
    if (purlType && validTarget) {
      for (const pkg of packages) {
        try {
          const ecosystem = validateTrivyPackageIdentity(pkg, result, purlType, verifiedLocalGoModule);
          packageCount += 1;
          categories.add(result.Class);
          if (result.Class === 'lang-pkgs') ecosystemEvidence.add(ecosystem);
        } catch (error) {
          failures.push(`${description}: Trivy ${error.message} in result ${resultIndex}.`);
        }
      }
    }

    const vulnerabilities = Array.isArray(result.Vulnerabilities) ? result.Vulnerabilities : [];
    for (const [findingIndex, vulnerability] of vulnerabilities.entries()) {
      try {
        validateTrivyVulnerabilityRecord(vulnerability, `${description} result ${resultIndex} finding ${findingIndex}`);
        severityCounts[vulnerability.Severity] += 1;
        if (Object.hasOwn(blockingCounts, vulnerability.Severity)) {
          blockingCounts[vulnerability.Severity] += 1;
        }
      } catch (error) {
        failures.push(`${description}: ${error.message}`);
      }
    }
  }

  if (packageCount === 0) failures.push(`${description}: Trivy report contains no resolved package inventory.`);
  for (const category of contract?.expectedScanCategories ?? []) {
    if (!categories.has(category)) {
      failures.push(`${description}: Trivy report has no complete ${category} package inventory.`);
    }
  }
  const sbomComponents = [rawSbom, vendorSbom].flatMap((doc) => Array.isArray(doc?.components) ? doc.components : []);
  const sbomEcosystems = new Set(sbomComponents
    .map((component) => parsePackageUrl(component?.purl))
    .filter((purl) => purl?.version)
    .map((purl) => purl.type));
  for (const ecosystem of contract?.expectedPackageEcosystems ?? []) {
    if (!ecosystemEvidence.has(ecosystem)) {
      failures.push(`${description}: Trivy language package inventory is missing expected ${ecosystem} package identities.`);
    }
    if (!sbomEcosystems.has(ecosystem)) {
      failures.push(`${description}: independent Syft SBOM is missing expected ${ecosystem} package identities.`);
    }
  }

  return { failures, severityCounts, blockingCounts, packageCount, javaPackagesPresent };
}

export function verifyRawBoundImageSbom(rawSbom, boundSbom, evidence, description = 'image', failures = []) {
  if (!rawSbom || typeof rawSbom !== 'object' || Array.isArray(rawSbom)
    || !boundSbom || typeof boundSbom !== 'object' || Array.isArray(boundSbom)) {
    failures.push(`${description}: raw or identity-bound CycloneDX SBOM is missing or malformed.`);
    return failures;
  }
  const rawProperties = readSbomProperties(rawSbom, 'raw', description, failures);
  const boundProperties = readSbomProperties(boundSbom, 'bound', description, failures);
  if (!rawProperties || !boundProperties) return failures;
  const requiredProperties = imageSbomIdentityBindings(evidence ?? {});
  const derivedPropertyNames = new Set(requiredProperties.keys());
  if (rawProperties.some((property) => isImageSbomIdentityProperty(property?.name))) {
    failures.push(`${description}: raw SBOM already contains derived identity properties.`);
  }
  for (const [propertyName, propertyValue] of requiredProperties) {
    const matches = boundProperties.filter((property) => property?.name === propertyName);
    if (matches.length !== 1 || matches[0]?.value !== propertyValue) {
      failures.push(`${description}: SBOM identity binding ${propertyName} is missing, duplicated, or mismatched.`);
    }
  }
  const raw = structuredClone(rawSbom);
  const bound = structuredClone(boundSbom);
  raw.metadata = { ...raw.metadata, properties: rawProperties };
  bound.metadata = {
    ...bound.metadata,
    properties: boundProperties.filter((property) => !derivedPropertyNames.has(property?.name)),
  };
  if (JSON.stringify(raw) !== JSON.stringify(bound)) {
    failures.push(`${description}: image identity binding changed raw Syft SBOM evidence outside derived identity properties.`);
  }
  return failures;
}

function readSbomProperties(sbom, kind, description, failures) {
  const metadata = sbom.metadata;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    failures.push(`${description}: ${kind} SBOM metadata is malformed.`);
    return null;
  }
  const properties = metadata.properties;
  if (properties === undefined) return [];
  if (!Array.isArray(properties)) {
    failures.push(`${description}: ${kind} SBOM metadata properties are malformed.`);
    return null;
  }
  for (const [index, property] of properties.entries()) {
    if (!property || typeof property !== 'object' || Array.isArray(property)
      || typeof property.name !== 'string' || property.name.length === 0
      || typeof property.value !== 'string') {
      failures.push(`${description}: ${kind} SBOM metadata property ${index} is malformed.`);
      return null;
    }
  }
  return properties;
}
