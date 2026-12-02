#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs';
import { assertImagePolicyDecision } from './image-policy-decision.mjs';
import { SECURITY_POLICY, vulnerabilityStatusLabel } from '../config/policy.mjs';

const [decisionPath, uploadOutcome] = process.argv.slice(2);
if (!decisionPath || !uploadOutcome || process.argv.length !== 4) {
  throw new Error('Usage: node assert-image-policy-decision.mjs <decision.json> <upload-outcome>');
}
const decision = JSON.parse(readFileSync(decisionPath, 'utf8'));
if (process.env.GITHUB_STEP_SUMMARY && decision?.severityCounts) {
  const counts = SECURITY_POLICY.vulnerabilityPolicy.visibleSeverities.map((severity) => {
    const count = decision.severityCounts[severity];
    return `- ${severity} ${Number.isSafeInteger(count) && count >= 0 ? count : 'invalid'}`;
  }).join('\n');
  appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    `## Image vulnerability scan\n\n**${vulnerabilityStatusLabel(decision)}**\n\n${counts}\n\n`);
}
assertImagePolicyDecision(decision, uploadOutcome);
process.stdout.write('Required image vulnerability policy passed after evidence upload.\n');
