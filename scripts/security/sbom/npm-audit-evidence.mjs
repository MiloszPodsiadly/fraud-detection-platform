import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { SECURITY_POLICY, evaluateVulnerabilityPolicy } from '../config/policy.mjs';

export const NPM_VULNERABILITY_LEVELS = ['info', 'low', 'moderate', 'high', 'critical'];

export function evaluateNpmAuditReport(report, lockfile, {
  thresholdSeverities = SECURITY_POLICY.vulnerabilityPolicy.npmBlockingSeverities, enforcementMode,
} = {}) {
  const counts = report?.metadata?.vulnerabilities;
  const packages = lockfile?.packages;
  if (!isRecord(packages) || !isRecord(packages['']) || Object.values(packages).some((item) => !isRecord(item))
    || report?.auditReportVersion !== 2
    || !isRecord(report.vulnerabilities) || Object.hasOwn(report, 'error') || !isRecord(counts)) {
    throw new Error('npm audit report is missing or malformed.');
  }
  const lockedPackageCount = Object.entries(packages)
    .filter(([name, item]) => name !== '' && item.link !== true).length;
  if (report.metadata.dependencies?.total !== lockedPackageCount) {
    throw new Error('npm audit report dependency count does not match the locked graph.');
  }

  const actual = Object.fromEntries(NPM_VULNERABILITY_LEVELS.map((severity) => [severity, 0]));
  for (const [name, finding] of Object.entries(report.vulnerabilities)) {
    if (!isRecord(finding) || finding.name !== name || !Object.hasOwn(actual, finding.severity)
      || typeof finding.range !== 'string' || finding.range.length === 0
      || !Array.isArray(finding.via) || finding.via.length === 0
      || finding.via.some((entry) => typeof entry === 'string' ? entry.length === 0
        : !isRecord(entry) || !Number.isSafeInteger(entry.source) || entry.source <= 0
          || !Object.hasOwn(actual, entry.severity) || typeof entry.url !== 'string' || entry.url.length === 0)
      || !Array.isArray(finding.nodes) || finding.nodes.length === 0
      || finding.nodes.some((node) => typeof node !== 'string' || node.length === 0
        || !Object.hasOwn(packages, node)
        || (node.split('node_modules/').at(-1) !== name && packages[node].name !== name))) {
      throw new Error('npm audit report contains malformed findings or findings outside the lockfile.');
    }
    actual[finding.severity] += 1;
  }
  const total = Object.values(actual).reduce((sum, count) => sum + count, 0);
  if (counts.total !== total || NPM_VULNERABILITY_LEVELS.some((severity) => counts[severity] !== actual[severity])) {
    throw new Error('npm audit report vulnerability counts disagree with its findings.');
  }
  const thresholdCount = thresholdSeverities.reduce((sum, severity) => sum + actual[severity], 0);
  return {
    auditReportVersion: report.auditReportVersion, lockedPackageCount, vulnerabilities: { ...actual, total },
    thresholdCount, ...evaluateVulnerabilityPolicy({ findingCount: total, thresholdCount, enforcementMode }),
  };
}

export function validateNpmAuditExit(result, findingCount) {
  if (result.error || result.signal || result.status !== (findingCount > 0 ? 1 : 0)) {
    throw new Error(`npm audit execution did not return the expected exit status for its validated findings (${result.error?.code ?? result.signal ?? result.status}).`);
  }
}

export function runLockedNpmAudit({ packageDirectory, outputPath, npmCliPath, verify }) {
  const packageJson = JSON.parse(readFileSync(join(packageDirectory, 'package.json'), 'utf8'));
  const lockfile = JSON.parse(readFileSync(join(packageDirectory, 'package-lock.json'), 'utf8'));
  if (!packageJson.name || packageJson.name !== lockfile.name || packageJson.name !== lockfile.packages?.['']?.name) {
    throw new Error('npm audit package identity does not match its lockfile.');
  }
  const options = { cwd: packageDirectory, timeout: 3 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 };
  const run = (args) => npmCliPath
    ? spawnSync(process.execPath, [resolve(npmCliPath), ...args], options)
    : spawnSync('npm', args, { ...options, shell: process.platform === 'win32' });
  mkdirSync(dirname(outputPath), { recursive: true });
  rmSync(outputPath, { force: true });
  const version = run(['--version']);
  if (version.error || version.signal || version.status !== 0
    || version.stdout?.toString('utf8').trim() !== SECURITY_POLICY.tools.npm) {
    throw new Error(`npm audit requires pinned npm ${SECURITY_POLICY.tools.npm}.`);
  }
  const result = run(['audit', '--json', '--audit-level=info', '--package-lock-only']);
  if (result.stdout?.length) writeFileSync(outputPath, result.stdout);
  if (result.error || result.signal) validateNpmAuditExit(result, 0);

  let report;
  try {
    report = JSON.parse(result.stdout?.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('npm audit returned malformed JSON evidence.');
  }
  const summary = verify(packageJson, lockfile, report);
  validateNpmAuditExit(result, summary.vulnerabilities.total);
  return summary;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
