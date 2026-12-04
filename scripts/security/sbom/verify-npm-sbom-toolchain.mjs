import { evaluateNpmAuditReport, NPM_VULNERABILITY_LEVELS } from './npm-audit-evidence.mjs';

export function verifyNpmSbomToolchainEvidence(packageJson, lockfile, auditReport, source = 'npm SBOM toolchain', enforcementMode) {
  const directAjvVersion = packageJson?.dependencies?.ajv;
  if (directAjvVersion !== '8.20.0'
    || lockfile?.packages?.['']?.dependencies?.ajv !== directAjvVersion) {
    throw new Error(`${source} must directly pin AJV 8.20.0 in its package manifest and lockfile.`);
  }

  const ajvPackages = Object.entries(lockfile.packages ?? {})
    .filter(([path, record]) => path.split('node_modules/').at(-1) === 'ajv' || record?.name === 'ajv');
  if (ajvPackages.length === 0 || ajvPackages.some(([, record]) => !isPatchedAjvVersion(record.version))) {
    throw new Error(`${source} contains a missing or unpatched AJV installation.`);
  }

  return {
    directAjvVersion,
    ajvInstallations: ajvPackages.map(([path, record]) => ({ path, version: record.version })),
    ...evaluateNpmAuditReport(auditReport, lockfile, { thresholdSeverities: NPM_VULNERABILITY_LEVELS, enforcementMode }),
  };
}

function isPatchedAjvVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:\+[^-+]+)?$/.exec(version ?? '');
  return Boolean(match && (Number(match[1]) > 8 || (Number(match[1]) === 8 && Number(match[2]) >= 18)));
}
