import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { evaluateVulnerabilityPolicy, validateSecurityPolicy, vulnerabilityStatusLabel } from "./policy.mjs";

const policyPath = new URL("./security-policy.json", import.meta.url);
const baseline = JSON.parse(fs.readFileSync(policyPath, "utf8"));

test("accepts the central security policy baseline", () => {
  assert.doesNotThrow(() => validateSecurityPolicy(structuredClone(baseline)));
});

test("pins the Syft Linux amd64 release archive integrity identity", () => {
  const policy = structuredClone(baseline);
  assert.match(policy.downloadIntegrity.syftLinuxAmd64Sha256, /^[a-f0-9]{64}$/);
  delete policy.downloadIntegrity.syftLinuxAmd64Sha256;
  assert.throws(() => validateSecurityPolicy(policy), /Central security policy is malformed/);
});

test("requires a supported vulnerability mode and independent configuration thresholds", () => {
  const policy = structuredClone(baseline);
  assert.equal(policy.vulnerabilityPolicy.mode, "report-only");
  policy.vulnerabilityPolicy.mode = "enforce";
  assert.doesNotThrow(() => validateSecurityPolicy(structuredClone(policy)));
  for (const mode of [undefined, "warn", 1]) {
    policy.vulnerabilityPolicy.mode = mode;
    assert.throws(() => validateSecurityPolicy(policy), /Central security policy is malformed/);
  }
  policy.vulnerabilityPolicy.mode = "report-only";
  delete policy.misconfigurationPolicy;
  assert.throws(() => validateSecurityPolicy(policy), /Central security policy is malformed/);
});

test("only assessed threshold findings change their gate decision by mode", () => {
  for (const enforcementMode of ["report-only", "enforce"]) {
    const evaluate = (findingCount, thresholdCount, evidenceValid = true) => evaluateVulnerabilityPolicy({
      findingCount, thresholdCount, evidenceValid, enforcementMode,
    });
    assert.equal(evaluate(0, 0).vulnerabilityStatus, "CLEAN");
    assert.equal(evaluate(0, 0).policyDecision, "PASS");
    assert.equal(evaluate(1, 0).vulnerabilityStatus, "FINDINGS_PRESENT");
    assert.equal(evaluate(1, 0).policyDecision, "PASS");
    assert.equal(evaluate(2, 1).executionDecision, "PASS");
    assert.equal(evaluate(2, 1).policyDecision, enforcementMode === "enforce" ? "FAIL" : "PASS");
    assert.equal(evaluate(0, 0, false).executionDecision, "FAIL");
    assert.equal(evaluate(0, 0, false).policyDecision, "FAIL");
    assert.equal(evaluate(0, 0, false).vulnerabilityStatus, "INVALID");
  }
  assert.equal(vulnerabilityStatusLabel(evaluateVulnerabilityPolicy({ findingCount: 1, thresholdCount: 1 })),
    "VULNERABILITY FINDINGS PRESENT — REPORT ONLY");
});

test("rejects malformed Kafka consumer job lists and artifact prefixes", () => {
  const mutations = [
    (policy) => { policy.platformGate.kafkaImageConsumers = []; },
    (policy) => { policy.platformGate.kafkaImageConsumers.push(policy.platformGate.kafkaImageConsumers[0]); },
    (policy) => { policy.platformGate.kafkaImageRequiredStatusJobs = ["missing-job"]; },
    (policy) => { policy.platformGate.kafkaRuntimeEvidenceJobs = ["unconfigured-consumer"]; },
    (policy) => { policy.platformGate.kafkaImageConsumerArtifactPrefix = "../escape"; },
    (policy) => { policy.platformGate.kafkaRuntimeEvidenceArtifactPrefix = policy.platformGate.kafkaImageConsumerArtifactPrefix; },
  ];
  for (const mutate of mutations) {
    const policy = structuredClone(baseline);
    mutate(policy);
    assert.throws(() => validateSecurityPolicy(policy), /Central security policy is malformed/);
  }
});

test("rejects malformed security evidence and functional proof job inventories", () => {
  const mutations = [
    (policy) => { policy.platformGate.securityEvidenceJobs = []; },
    (policy) => { policy.platformGate.securityEvidenceJobs = ["unknown-job"]; },
    (policy) => { policy.platformGate.functionalProofJobs = ["unknown-job"]; },
    (policy) => { policy.platformGate.requiredProducerJobs.push(policy.platformGate.requiredProducerJobs[0]); },
    (policy) => { policy.platformGate.kafkaImageRequiredStatusJobs = ["kafka-image-consumer-evidence"]; },
  ];
  for (const mutate of mutations) {
    const policy = structuredClone(baseline);
    mutate(policy);
    assert.throws(() => validateSecurityPolicy(policy), /Central security policy is malformed/);
  }
});

test("rejects unsafe or ambiguous required evidence file names", () => {
  const mutations = [
    (policy) => { policy.platformGate.requiredFiles.kafkaImageConsumers = "../kafka.json"; },
    (policy) => { policy.platformGate.requiredFiles.kafkaRuntimeConsumerEvidence = "bad name.json"; },
    (policy) => { policy.platformGate.requiredFiles.kafkaRuntimeConsumerEvidence = policy.platformGate.requiredFiles.kafkaImageConsumers; },
    (policy) => { policy.platformGate.requiredFiles.sbomDocuments.push(policy.platformGate.requiredFiles.sbomDocuments[0]); },
  ];
  for (const mutate of mutations) {
    const policy = structuredClone(baseline);
    mutate(policy);
    assert.throws(() => validateSecurityPolicy(policy), /Central security policy is malformed/);
  }
});
