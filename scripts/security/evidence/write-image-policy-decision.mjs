#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { evaluateImagePolicyDecision } from './image-policy-decision.mjs';

const outputDirectory = process.env.OUTPUT_DIRECTORY;
if (!outputDirectory) throw new Error('OUTPUT_DIRECTORY is required.');
mkdirSync(outputDirectory, { recursive: true });
const files = SECURITY_POLICY.artifacts.imageEvidenceFiles;
const initialFailures = [];
function readJson(name, required = true) {
  const file = join(outputDirectory, name);
  if (!existsSync(file)) {
    if (required) initialFailures.push(`${name} is missing.`);
    return null;
  }
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch (error) { initialFailures.push(`${name} is invalid JSON: ${error.message}`); return null; }
}
function readText(name, required = true) {
  const file = join(outputDirectory, name);
  if (!existsSync(file)) {
    if (required) initialFailures.push(`${name} is missing.`);
    return null;
  }
  return readFileSync(file, 'utf8');
}
function sha256(name, required = true) {
  const file = join(outputDirectory, name);
  if (!existsSync(file)) {
    if (required) initialFailures.push(`${name} is missing for integrity verification.`);
    return null;
  }
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

const vulnerabilityDatabaseMetadata = readJson(files.trivyDatabaseMetadata);
const javaDatabaseMetadata = readJson(files.trivyJavaDatabaseMetadata, false);
const decision = evaluateImagePolicyDecision({
  expected: {
    testedGitSha: process.env.EXPECTED_GIT_SHA,
    runId: process.env.GITHUB_RUN_ID,
    runAttempt: process.env.GITHUB_RUN_ATTEMPT,
    imageRef: process.env.EXPECTED_IMAGE_REF,
    imagePlatform: process.env.EXPECTED_PLATFORM,
    logicalName: process.env.EXPECTED_LOGICAL_NAME,
    source: process.env.EXPECTED_SOURCE,
  },
  outcomes: {
    imageEvidence: process.env.IMAGE_EVIDENCE_OUTCOME,
    trivy: process.env.TRIVY_OUTCOME,
    sbom: process.env.SBOM_OUTCOME,
    sbomBinding: process.env.SBOM_BINDING_OUTCOME,
    identityRecheck: process.env.IDENTITY_RECHECK_OUTCOME,
    scanResult: process.env.SCAN_RESULT_OUTCOME,
  },
  evidence: readJson(files.evidence),
  scanResult: readJson(files.scanResult),
  trivyReport: readJson(files.trivy),
  ryukGoScan: readJson(files.ryukGoScan, false),
  mongoshScan: readJson(files.mongoshScan, false),
  localGoModules: readJson(files.localGoModules, false),
  vulnerabilityDatabaseMetadata,
  javaDatabaseMetadata,
  dockerImageInspect: readText(files.dockerInspect),
  dockerImageInspectAfterScan: readText(files.dockerInspectAfterScan),
  rawSbom: readJson(files.rawSbom),
  boundSbom: readJson(files.boundSbom),
  artifactHashes: {
    evidence: sha256(files.evidence),
    dockerInspect: sha256(files.dockerInspect),
    dockerImageInspectAfterScan: sha256(files.dockerInspectAfterScan),
    trivy: sha256(files.trivy),
    ryukGoScan: sha256(files.ryukGoScan, false),
    mongoshScan: sha256(files.mongoshScan, false),
    localGoModules: sha256(files.localGoModules, false),
    trivyDatabaseMetadata: sha256(files.trivyDatabaseMetadata),
    trivyJavaDatabaseMetadata: sha256(files.trivyJavaDatabaseMetadata, false),
    rawSbom: sha256(files.rawSbom),
    boundSbom: sha256(files.boundSbom),
  },
  initialFailures,
});
writeFileSync(join(resolve(outputDirectory), files.policyDecision), `${JSON.stringify(decision, null, 2)}\n`);
process.stdout.write(`Image policy decision: ${decision.policyDecision}\n`);
