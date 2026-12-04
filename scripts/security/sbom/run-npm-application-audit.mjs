#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SECURITY_POLICY, vulnerabilityStatusLabel } from '../config/policy.mjs';
import { NPM_VULNERABILITY_LEVELS, evaluateNpmAuditReport, runLockedNpmAudit } from './npm-audit-evidence.mjs';

const summary = runLockedNpmAudit({
  packageDirectory: fileURLToPath(new URL('../../../analyst-console-ui/', import.meta.url)),
  outputPath: fileURLToPath(new URL(`../../../target/security/${SECURITY_POLICY.platformGate.requiredFiles.npmAudit}`, import.meta.url)),
  npmCliPath: process.env.NPM_CLI_PATH,
  verify: (_packageJson, lockfile, report) => evaluateNpmAuditReport(report, lockfile),
});
const lines = [
  '## Frontend npm audit',
  '',
  `**${vulnerabilityStatusLabel(summary)}**`,
  '',
  ...NPM_VULNERABILITY_LEVELS.map((severity) => `- ${severity} ${summary.vulnerabilities[severity]}`),
  '',
];
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
console.log(`npm audit ${summary.policyDecision} in ${summary.enforcementMode}, ${summary.vulnerabilities.total} findings across ${summary.lockedPackageCount} locked packages.`);
if (summary.policyDecision !== 'PASS') process.exitCode = 1;
