import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { validateSecurityPolicy } from "./policy.mjs";

const policyPath = new URL("./security-policy.json", import.meta.url);
const baseline = JSON.parse(fs.readFileSync(policyPath, "utf8"));

test("accepts the central security policy baseline", () => {
  assert.doesNotThrow(() => validateSecurityPolicy(structuredClone(baseline)));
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
