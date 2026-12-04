#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { SECURITY_POLICY } from '../config/policy.mjs';
import { imageEntry } from '../config/image-inventory.mjs';

function producerAttemptIsEffective(producerAttempt, consumerAttempt) {
  if (!/^[1-9][0-9]*$/.test(producerAttempt ?? '') || !/^[1-9][0-9]*$/.test(consumerAttempt ?? '')) {
    return false;
  }
  return BigInt(producerAttempt) <= BigInt(consumerAttempt);
}

export function validateKafkaRuntimePreflight(environment, requestedProject) {
  if (environment.FDP_REQUIRE_PRELOADED_KAFKA !== undefined
    && environment.FDP_REQUIRE_PRELOADED_KAFKA !== 'true'
    && environment.FDP_REQUIRE_PRELOADED_KAFKA !== 'false') {
    throw new Error('FDP_REQUIRE_PRELOADED_KAFKA must be exactly true or false when provided.');
  }
  const preloadRequired = environment.FDP_REQUIRE_PRELOADED_KAFKA === 'true';
  const preloadedImage = environment.KAFKA_PRELOADED_IMAGE;
  if (preloadedImage !== undefined && preloadedImage !== 'true' && preloadedImage !== 'false') {
    throw new Error('KAFKA_PRELOADED_IMAGE must be exactly true or false when provided.');
  }
  if (preloadRequired && preloadedImage !== 'true') {
    throw new Error('Required preloaded Kafka image is missing before Compose startup: KAFKA_PRELOADED_IMAGE.');
  }
  if (!preloadRequired && preloadedImage !== 'true') {
    return { mode: 'local-build', requestedProject: requestedProject ?? null };
  }
  const imageRef = imageEntry('infrastructure', 'apache-kafka-runtime')?.imageRef;
  const expectedProject = environment.KAFKA_RUNTIME_EXPECTED_PROJECT;
  const required = [
    ['KAFKA_VERIFIED_IMAGE_ID', /^sha256:[a-f0-9]{64}$/],
    ['KAFKA_VERIFIED_MANIFEST_DIGEST', /^sha256:[a-f0-9]{64}$/],
    ['KAFKA_VERIFIED_CONFIG_DIGEST', /^sha256:[a-f0-9]{64}$/],
    ['KAFKA_VERIFIED_ARCHIVE_SHA256', /^[a-f0-9]{64}$/],
    ['KAFKA_VERIFIED_IMAGE_REF', null],
    ['KAFKA_VERIFIED_IMAGE_PLATFORM', null],
    ['KAFKA_VERIFIED_IMAGE_ID_KIND', null],
    ['KAFKA_VERIFIED_PRODUCER_ARTIFACT_ID', /^[1-9][0-9]*$/],
    ['KAFKA_VERIFIED_PRODUCER_ATTEMPT', /^[1-9][0-9]*$/],
    ['GITHUB_SHA', /^[a-f0-9]{40}$/],
    ['GITHUB_RUN_ID', /^[1-9][0-9]*$/],
    ['GITHUB_RUN_ATTEMPT', /^[1-9][0-9]*$/],
  ];
  const missingOrMalformed = required.filter(([name, pattern]) => {
    const value = environment[name];
    return typeof value !== 'string' || value.length === 0 || (pattern && !pattern.test(value));
  }).map(([name]) => name);
  const validProducerAttempt = producerAttemptIsEffective(
    environment.KAFKA_VERIFIED_PRODUCER_ATTEMPT,
    environment.GITHUB_RUN_ATTEMPT,
  );
  if (environment.KAFKA_PRELOADED_IMAGE !== 'true'
    || missingOrMalformed.length > 0
    || !/^[a-z0-9][a-z0-9_-]*$/.test(expectedProject ?? '')
    || expectedProject !== requestedProject
    || environment.KAFKA_VERIFIED_IMAGE_REF !== imageRef
    || environment.KAFKA_VERIFIED_IMAGE_PLATFORM !== SECURITY_POLICY.platforms.image
    || !SECURITY_POLICY.imageIdentity.dockerImageIdKinds.includes(environment.KAFKA_VERIFIED_IMAGE_ID_KIND)
    || !validProducerAttempt) {
    if (expectedProject !== requestedProject) missingOrMalformed.push('KAFKA_RUNTIME_EXPECTED_PROJECT');
    if (environment.KAFKA_VERIFIED_IMAGE_REF !== imageRef) missingOrMalformed.push('KAFKA_VERIFIED_IMAGE_REF');
    if (environment.KAFKA_VERIFIED_IMAGE_PLATFORM !== SECURITY_POLICY.platforms.image) missingOrMalformed.push('KAFKA_VERIFIED_IMAGE_PLATFORM');
    if (!SECURITY_POLICY.imageIdentity.dockerImageIdKinds.includes(environment.KAFKA_VERIFIED_IMAGE_ID_KIND)) {
      missingOrMalformed.push('KAFKA_VERIFIED_IMAGE_ID_KIND');
    }
    if (!validProducerAttempt) {
      missingOrMalformed.push('KAFKA_VERIFIED_PRODUCER_ATTEMPT');
    }
    throw new Error(`Preloaded Kafka runtime identity is incomplete or inconsistent before Compose startup: ${[...new Set(missingOrMalformed)].join(', ')}.`);
  }
  return {
    mode: 'preloaded-image',
    requestedProject,
    imageRef,
    platform: environment.KAFKA_VERIFIED_IMAGE_PLATFORM,
    producerArtifactId: environment.KAFKA_VERIFIED_PRODUCER_ARTIFACT_ID,
    producerAttempt: environment.KAFKA_VERIFIED_PRODUCER_ATTEMPT,
    testedSha: environment.GITHUB_SHA,
  };
}

function main(args) {
  if (args.length !== 1) throw new Error('Usage: validate-kafka-runtime-preflight.mjs <requested-compose-project>');
  const result = validateKafkaRuntimePreflight(process.env, args[0]);
  process.stdout.write(`Kafka runtime preflight passed for ${result.mode} mode.\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try { main(process.argv.slice(2)); }
  catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
