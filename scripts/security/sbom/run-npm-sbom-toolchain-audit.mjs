#!/usr/bin/env node
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vulnerabilityStatusLabel } from '../config/policy.mjs';
import { NPM_SBOM_TOOLCHAIN_PACKAGE_NAME, resolveNpmSbomAuditPaths } from './npm-sbom-audit-paths.mjs';
import { runLockedNpmAudit } from './npm-audit-evidence.mjs';
import { verifyNpmSbomToolchainEvidence } from './verify-npm-sbom-toolchain.mjs';

const [outputPathArgument, packageDirectoryArgument, npmCliPathArgument] = process.argv.slice(2);
if (!outputPathArgument || !packageDirectoryArgument || process.argv.length > 5) {
  throw new Error('Usage: node run-npm-sbom-toolchain-audit.mjs <output-json-path> <verified-package-dir> [npm-cli-path]');
}

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const paths = resolveNpmSbomAuditPaths({
  repositoryRoot,
  outputPath: outputPathArgument,
  packageDirectory: packageDirectoryArgument,
});
const summary = runLockedNpmAudit({
  ...paths,
  npmCliPath: npmCliPathArgument ?? process.env.NPM_CLI_PATH,
  verify(packageJson, lockfile, report) {
    if (packageJson.name !== NPM_SBOM_TOOLCHAIN_PACKAGE_NAME) {
      throw new Error('npm audit package identity does not match the locked SBOM toolchain.');
    }
    return verifyNpmSbomToolchainEvidence(packageJson, lockfile, report);
  },
});
process.stdout.write(`npm SBOM toolchain audit: ${vulnerabilityStatusLabel(summary)}, ${summary.vulnerabilities.total} findings across ${summary.lockedPackageCount} locked packages.\n`);
if (summary.policyDecision !== 'PASS') process.exitCode = 1;
