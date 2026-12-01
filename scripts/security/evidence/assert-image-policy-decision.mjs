#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { assertImagePolicyDecision } from './image-policy-decision.mjs';

const [decisionPath, uploadOutcome] = process.argv.slice(2);
if (!decisionPath || !uploadOutcome || process.argv.length !== 4) {
  throw new Error('Usage: node assert-image-policy-decision.mjs <decision.json> <upload-outcome>');
}
const decision = JSON.parse(readFileSync(decisionPath, 'utf8'));
assertImagePolicyDecision(decision, uploadOutcome);
process.stdout.write('Required image vulnerability policy passed after evidence upload.\n');
