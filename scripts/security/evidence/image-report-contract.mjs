import { ALL_SEVERITIES, BLOCKING_SEVERITIES, validateTrivyVulnerabilityRecord } from '../scanners/trivy-vulnerability-report.mjs';
import { imageSbomIdentityBindings, isImageSbomIdentityProperty } from './image-sbom-identity.mjs';
import { parsePackageUrl } from './package-url.mjs';

export function inspectTrivyImageEvidence({ results, rawSbom, contract, description = 'image' }) {
  const failures = [];
  const severityCounts = Object.fromEntries(ALL_SEVERITIES.map((severity) => [severity, 0]));
  const blockingCounts = Object.fromEntries(BLOCKING_SEVERITIES.map((severity) => [severity, 0]));
  const ecosystemEvidence = new Set();
  let packageCount = 0;
  let javaPackagesPresent = false;

  if (!Array.isArray(results) || results.length === 0) {
    failures.push(`${description}: Trivy Results is empty, missing, or invalid.`);
    return { failures, severityCounts, blockingCounts, packageCount, javaPackagesPresent };
  }

  for (const [resultIndex, result] of results.entries()) {
    if (!result || typeof result !== 'object' || Array.isArray(result)
      || typeof result.Target !== 'string' || result.Target.length === 0
      || (Object.hasOwn(result, 'Class') && (typeof result.Class !== 'string' || result.Class.length === 0))
      || (Object.hasOwn(result, 'Type') && (typeof result.Type !== 'string' || result.Type.length === 0))
      || (result.Vulnerabilities !== undefined && !Array.isArray(result.Vulnerabilities))) {
      failures.push(`${description}: Trivy contains malformed scan result ${resultIndex}.`);
      continue;
    }
    if (!Array.isArray(result.Packages)) {
      failures.push(`${description}: Trivy package inventory is missing in result ${resultIndex}.`);
    }
    const packages = Array.isArray(result.Packages) ? result.Packages : [];
    if (result.Class === 'lang-pkgs' && result.Type?.toLowerCase() === 'jar' && packages.length > 0) {
      javaPackagesPresent = true;
    }
    for (const pkg of packages) {
      if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)
        || typeof pkg.Name !== 'string' || pkg.Name.length === 0
        || typeof pkg.Version !== 'string' || pkg.Version.length === 0
        || (Object.hasOwn(pkg, 'Identifier') && (!pkg.Identifier || typeof pkg.Identifier !== 'object'
          || Array.isArray(pkg.Identifier)
          || (Object.hasOwn(pkg.Identifier, 'PURL') && typeof pkg.Identifier.PURL !== 'string')))) {
        failures.push(`${description}: Trivy package inventory contains a malformed package identity in result ${resultIndex}.`);
        continue;
      }
      packageCount += 1;
      const packageUrl = pkg.Identifier?.PURL;
      if (packageUrl !== undefined) {
        const parsedPackageUrl = parsePackageUrl(packageUrl);
        if (!parsedPackageUrl) {
          failures.push(`${description}: Trivy package ${pkg.Name} has an invalid package URL in result ${resultIndex}.`);
        } else if (parsedPackageUrl.version !== null && parsedPackageUrl.version !== pkg.Version) {
          failures.push(`${description}: Trivy package ${pkg.Name} version does not match its package URL in result ${resultIndex}.`);
        } else if (result.Class === 'lang-pkgs') {
          ecosystemEvidence.add(parsedPackageUrl.type);
        }
      } else if (result.Class === 'lang-pkgs') {
        failures.push(`${description}: Trivy language package ${pkg.Name} has no package URL in result ${resultIndex}.`);
      }
    }

    for (const [findingIndex, vulnerability] of (result.Vulnerabilities ?? []).entries()) {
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
    if (!results.some((result) => result?.Class === category
      && typeof result.Target === 'string' && result.Target.length > 0
      && Array.isArray(result.Packages) && result.Packages.length > 0)) {
      failures.push(`${description}: Trivy report has no complete ${category} package inventory.`);
    }
  }
  const sbomEcosystems = new Set((Array.isArray(rawSbom?.components) ? rawSbom.components : [])
    .map((component) => parsePackageUrl(component?.purl)?.type ?? null)
    .filter(Boolean));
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
