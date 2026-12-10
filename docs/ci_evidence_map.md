# CI Evidence Map

This map describes what each merge-blocking CI job proves and what it does not prove. It is evidence-oriented, not a claim that any single job covers security, runtime behavior, and deployment posture at once.

For partial reruns, CI aggregators resolve exact artifact IDs from authenticated metadata for the current workflow run. A successful producer that was not rerun may contribute its original artifact; a rerun producer must use its latest successful execution. A newer failed, cancelled, skipped, missing or expired producer artifact remains blocking. Selected artifacts stay bound to the repository, run ID, tested SHA, producer job and attempt, and their archive digests are verified during download. If an upstream image or Kafka producer changes, affected consumers must prove that exact producer ID and attempt. No artifact is reused from another run or revision.

## Backend Maven Build

Purpose:
- Run the full Maven verify lifecycle for backend modules.

Proves:
- Backend unit and integration tests wired into Maven still pass.
- Backend modules compile together.

Does not prove:
- Frontend runtime behavior, Docker image behavior, or external platform controls.

Required for merge:
- Yes

Primary proof files:
- `pom.xml`
- Backend `src/test` suites executed by `mvn -B verify`

Related FDP branches:
- FDP-42 through FDP-53

Candidate for consolidation:
- No
- Rationale: This is the broad backend regression baseline and should stay diagnosable.

## Build and verify the shared BuildKit image

Job ID:
- `hardened-buildkit`

Evidence:
- The OCI archive, source lock, binary provenance, cold and warm build logs, Trivy report, and identity-bound Syft SBOM.
- Consumers verify the producer's artifact ID, run, attempt, tested revision, archive hash, and running BuildKit worker.

## Build shared patched Kafka test image

Job ID:
- `kafka-test-image`

Purpose:
- Build one pinned Kafka test image and preserve the OCI bytes and producer metadata consumed by Testcontainers and Compose CI.

Proves:
- The producer action verifies the configured Kafka distribution and Java runtime inputs before building the image.
- The image identity is derived from the exported OCI manifest and config and recorded with the workflow SHA, run ID, run attempt, platform and archive digest.
- The archive and identity metadata are uploaded as `kafka-test-image-<GITHUB_SHA>-<RUN_ID>-<RUN_ATTEMPT>`; the producer exposes that upload's exact artifact ID and producer attempt to consumers.

Does not prove:
- Runtime behavior in Compose, compatibility with an existing Kafka data volume, or production broker availability.

Dependencies:
- Checkout of the workflow revision; no application test job is required to build the artifact.

Failure meaning:
- The source inputs, OCI identity proof, or producer artifact could not be verified or preserved. Kafka consumers and the final platform gate must fail closed if the producer is unavailable.

Primary proof files:
- `.github/actions/build-kafka-test-image/action.yml`
- `.github/actions/load-kafka-test-image/action.yml`
- `scripts/security/evidence/oci-image-archive.mjs`
- `.github/workflows/ci.yml`

Required for merge:
- Yes, through `Platform Security Gate` and required Kafka consumers.

## Aggregate shared Kafka artifact consumers

Job ID:
- `kafka-image-consumer-evidence`

Purpose:
- Independently compare the producer OCI artifact with every required consumer and the Kafka containers used by Compose runtime smoke jobs.

Proves:
- Producer evidence belongs to the tested SHA and run ID; each consumer records the exact producer artifact ID and producer attempt separately from its own current run attempt.
- Every consumer records the same immutable Docker image ID, OCI manifest/config digests and archive digest as the producer.
- Compose runtime evidence identifies the expected broker and initializer containers and records their inspected runtime states.
- Missing, stale, failed, skipped, duplicated or mismatched evidence produces a failing aggregate.

Does not prove:
- Kafka application-level correctness beyond the separate functional and runtime jobs, or production durability and recovery.

Dependencies:
- `kafka-test-image`, all configured Kafka image consumers, and `compose-ci`; the job runs after their outcomes are known so it can report missing evidence.

Primary proof files:
- `scripts/security/evidence/validate-kafka-image-consumers.mjs`
- `scripts/security/evidence/write-kafka-runtime-consumer-evidence.mjs`
- `scripts/security/config/security-policy.json`
- `.github/workflows/ci.yml`

Failure meaning:
- A required consumer or runtime proof did not succeed, or the supplied artifact does not match the selected producer artifact, producer attempt, image identity, or current consumer attempt.

Required for merge:
- Yes, through `Platform Security Gate`.

## Patched Kafka Runtime Image

Job IDs:
- `docker-compose-ci.yml::image-inventory`
- `docker-compose-ci.yml::infrastructure-images[apache-kafka-runtime]`
- `docker-compose-ci.yml::infrastructure-images[temurin-kafka-runtime]`
- `docker-compose-ci.yml::service-images[node-builder]`
- `docker-compose-ci.yml::image-scan-evidence`

Purpose:
- Build and scan the Kafka runtime used by Compose and Testcontainers.

Proves:
- Kafka 4.4.0 is unpacked from the official release archive only after its published SHA-512 matches.
- The built image runs the fixed Temurin 25.0.5.1+2 runtime from Eclipse Adoptium.
- The final image and its pinned Temurin base are scanned, and image evidence is tied to the workflow revision.
- The npm-patched Node builder stage is scanned separately from the final Nginx image; its matrix entry is part of the service image group.
- The checked-in image inventory drives bounded backend, service, and infrastructure matrices. The aggregate gate requires every matrix job and every expected image artifact to succeed, with a HIGH/CRITICAL-clean Trivy report and a CycloneDX SBOM bound to the scanned image ID.
- Buildx manifest and config digests are recorded independently. Pinned registry references are resolved from hashed raw manifest bytes to the `linux/amd64` platform manifest, whose config digest must match the image loaded by Docker for scanning.
- Compose points broker data at the single named `kafka-data` volume. The custom image declares no Docker volumes, so Compose and Testcontainers do not get hidden anonymous Kafka mounts; Testcontainers use their disposable container layer.

Does not prove:
- Kafka runtime behavior, existing-data migration, KRaft downgrade safety, or backup restoration.
- Production authentication, availability, or disaster recovery.

Primary proof files:
- `deployment/Dockerfile.kafka`
- `deployment/docker-compose.yml`
- `.github/actions/scan-built-image/action.yml`
- `.github/workflows/docker-compose-ci.yml`
- `scripts/security/run-security-gate.mjs image-inventory`
- `scripts/security/evidence/inspect-pinned-image-platform.mjs`
- `scripts/security/run-security-gate.mjs image-evidence`

Required for merge:
- Yes

## Redis ACL Runtime Equivalence

Job IDs:
- `ci.yml::backend`
- `docker-compose-ci.yml::infrastructure-images[redis-runtime]`

Purpose:
- Exercise the production Redis ACL policy against the pinned Redis 8.12 image used by Compose and Testcontainers.

Proves:
- The default Redis user is disabled and invalid credentials fail authentication.
- Feature-enricher and alert-service users can access only their configured key namespaces and required commands.
- Cross-namespace reads/writes, global administration/enumeration, and scripts crossing key ownership are rejected.
- Test-only cleanup uses a separate constrained fixture user; application credentials do not receive cleanup privileges.

Does not prove:
- Production Redis availability, backup restoration, or upgrade of existing Redis persistence files.
- That the required runtime tests passed for revisions other than the recorded workflow SHA.

Primary proof files:
- `deployment/redis-entrypoint.sh`
- `deployment/docker-compose.yml`
- `common-test-support/src/main/java/com/frauddetection/common/testsupport/container/RedisTestSupport.java`
- `alert-service/src/test/java/com/frauddetection/alert/security/redis/RedisAclIntegrationTest.java`
- `feature-enricher-service/src/test/java/com/frauddetection/enricher/persistence/RedisFeatureStoreIntegrationTest.java`
- `.github/workflows/docker-compose-ci.yml`

Required for merge:
- Yes

## Dense Graph Benchmark

Job ID:
- `graph-dense-benchmark`

Purpose:
- Measure bounded two-hop reads against a dense single-device hub in MongoDB.

Proves:
- The workload uses a synthetic owner to verify bounded reads at 100 prior occurrences and truncation at 500 and 1,000.
- The benchmark checks MongoDB query and document counts and records owner revalidations.
- Surefire XML requires the selected benchmark method to pass without skips.

Does not prove:
- Production Graph authorization/activation, a production SLO, or a globally atomic snapshot.

Execution:
- Maven and MongoDB Testcontainers run `MongoGraphProjectionWorkloadTest#singleHubDenseTwoHopMeasuresVerifiedAndTruncatedBounds`.

Required for merge:
- Yes

## Institutional Reliability Proof

Job ID:
- `institutional-reliability`

Purpose:
- Prove that scoring-occurrence ownership, Engine Intelligence recovery/read isolation, feedback lineage, and
  broker-backed outbox reliability remain coherent under persistence, replay, and concurrency.

Proves:
- The named institutional reliability suite executes with non-zero JUnit evidence.
- Exact scoring-occurrence identity, durable pending projection recovery, immutable feedback lineage, and outbox
  publication verification retain their fail-closed boundaries.
- The tested revision equals `GITHUB_SHA` before the suite runs.
- Surefire reports are uploaded as `institutional-reliability-<TESTED_GIT_SHA>` with missing evidence treated as an
  error.

Does not prove:
- Production infrastructure availability, external IAM, disaster recovery, legal non-repudiation, or correctness of
  revisions other than the recorded tested SHA.

Required for merge:
- Yes

Primary proof files:
- `alert-service/src/test/java/com/frauddetection/alert/engineintelligence/EngineIntelligencePendingProjectionReliabilityIntegrationTest.java`
- `alert-service/src/test/java/com/frauddetection/alert/messaging/ScoringOccurrenceProcessingMongoIntegrationTest.java`
- `alert-service/src/test/java/com/frauddetection/alert/feedback/FraudFeedbackOccurrenceSnapshotMongoIntegrationTest.java`
- `alert-service/src/test/java/com/frauddetection/alert/outbox/FraudAlertOutboxKafkaReliabilityIntegrationTest.java`
- `alert-service/src/test/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceApiArchitectureGuardTest.java`
- `alert-service/src/test/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceReadControllerSerializationTest.java`
- `alert-service/src/test/java/com/frauddetection/alert/observability/EngineIntelligenceOperationalMetricsCardinalityTest.java`
- `scripts/ci/verify-junit-reports.mjs`
- `.github/workflows/ci.yml`

Failure meaning:
- A required reliability invariant failed, the named suite did not execute completely, JUnit evidence is missing, or
  the reports cannot be tied to the exact workflow revision.

Candidate for consolidation:
- No
- Rationale: This is the bounded cross-cutting persistence and broker reliability proof for the alert service.

## FDP-42 Fraud Case Management

Purpose:
- Prove the FDP-81-reduced FraudCase surface, current regulated update, controller and security behavior.

Proves:
- Named FDP-42 backend test classes execute and produce Surefire XML.
- Removed-surface/current-surface guards, mutation invariant, controller and security slices remain covered.

Does not prove:
- FDP-50 through FDP-53 frontend architecture behavior or Docker image behavior.

Required for merge:
- Yes

Primary proof files:
- `alert-service/src/test/java/**/FraudCase*SurfaceTest.java`
- `alert-service/src/test/java/**/FraudCasePatchRegulatedMutationProofTest.java`
- `alert-service/src/test/java/**/FraudCaseRemovedRouteRuntimeTest.java`
- `alert-service/src/test/java/**/FraudCase*Test.java`
- `.github/workflows/ci.yml`

Related FDP branches:
- FDP-42

Candidate for consolidation:
- No
- Rationale: Backend surface-removal proof has different ownership from frontend architecture gates.

## FDP-45 Fraud Case Work Queue Read Model

Purpose:
- Prove the fraud-case work queue read model, cursor behavior, audit, and docs contract.

Proves:
- Read-model, cursor, filter, audit, legacy-route, OpenAPI, and docs tests execute.

Does not prove:
- Frontend workspace runtime ownership or Docker compose build behavior.

Required for merge:
- Yes

Primary proof files:
- `alert-service/src/test/java/**/FraudCaseWorkQueue*Test.java`
- `alert-service/src/test/java/**/FraudCase*Read*Test.java`
- `alert-service/src/test/java/**/ReadAccessAuditResponseAdviceMarkerTest.java`
- `docs/architecture/fraud_case_work_queue.md`

Related FDP branches:
- FDP-45

Candidate for consolidation:
- No
- Rationale: This is a large backend read-model proof suite.

## Python ML Checks

Purpose:
- Prove the Python ML service tests and model artifact loading.

Proves:
- ML unit tests pass and the trained model artifact can be loaded.

Does not prove:
- Backend authorization, frontend API boundaries, or Docker compose service integration.

Required for merge:
- Yes

Primary proof files:
- `ml-inference-service/tests`
- `ml-inference-service/app/models`

Related FDP branches:
- None

Candidate for consolidation:
- No
- Rationale: Different language/runtime and different failure mode.

## Resolved CycloneDX SBOMs

Job ID:
- `resolved-sbom`

Purpose:
- Publish the complete resolved Maven, npm, and Python dependency inventories for the tested revision.

Proves:
- Exactly one CycloneDX 1.6 artifact exists for each expected ecosystem, with populated components, valid package URLs, unique component references, and a SHA-256 recorded over the original file bytes.
- Maven reactor install, dependency-tree and plugin-resolution inventory, aggregate CycloneDX generation, and the Trivy rootfs scan use the same isolated `target/security/home/.m2/repository` lifecycle; Trivy does not rely on a separate `go-offline` repository.
- The manifest records the tested Git SHA and tracked Maven module POMs; the Python environment includes the hash-locked runtime requirements plus the pinned pip and setuptools installed in the service venv.
- Maven, npm, and Python generators validate their CycloneDX output; the Python generator wheel is pinned and SHA-256 checked before installation.

Does not prove:
- Final container image contents, OS packages, or container image identity; those are covered by the image scan evidence jobs.

Required for merge:
- Yes

Primary proof files:
- `.github/workflows/sbom.yml`
- `scripts/security/run-security-gate.mjs sbom-validation`
- `scripts/security/toolchain/install-pinned-cyclonedx-bom.sh`
- `deployment/python-build-tools-requirements.txt`
- `resolved-cyclonedx-sbom-<GITHUB_SHA>` workflow artifact

Related FDP branches:
- FDP-157

Candidate for consolidation:
- No
- Rationale: This is the required dependency-level inventory gate and complements final image SBOMs.

## Docker Compose CI

Job ID:
- `compose-ci`

Purpose:
- Run Compose configuration, runtime, repository security, and bounded image-scan producers inside the same CI workflow run as the final security decision.

Dependencies:
- The caller starts this reusable workflow after `kafka-test-image` has reported an outcome, even when that outcome failed. It passes the producer result, exact artifact ID and producer attempt; Kafka runtime and Kafka image proof fail with a clear diagnostic unless the producer succeeded, while configuration checks and unrelated image scans still run.

Proves:
- Compose overlays, runtime smoke paths, repository secrets/configuration/vulnerability controls, and all 26 inventory-driven image scans complete for the caller's tested revision.
- Every image matrix result and evidence artifact is checked by the reusable workflow's aggregate image validator.

Does not prove:
- Production IAM, external secret management, image signing enforcement, or registry provenance beyond the recorded digest identity.

Required for merge:
- Yes, through `Platform Security Gate`

Primary proof files:
- `.github/workflows/ci.yml`
- `.github/workflows/docker-compose-ci.yml`
- `scripts/security/config/image-security-inventory.json`
- `scripts/security/run-security-gate.mjs`

## Platform Security Gate

Job ID:
- `platform-security-gate`

Purpose:
- Publish the single final security decision after all required CI producers and historical proofs finish.

Proves:
- Every required producer succeeded; missing, failed, cancelled, or skipped producer outcomes fail the gate.
- Dependency audits, repository security reports, resolved SBOMs, 26 current image scans, four FDP-37/38/39 image proofs, and both image-evidence summaries exist for the tested SHA.
- The `platform-security-evidence-<GITHUB_SHA>` contract records PR head/merge SHA, run identity, policy and tool versions, producer outcomes, artifact names, and SHA-256 hashes for each downloaded evidence file.
- The job summary lists the final decision and any failed or missing evidence.

Does not prove:
- That GitHub branch protection or external platform controls have been configured to require this job.

Required for merge:
- Yes; `platform-security-gate` is the sole external required check. Its explicit dependencies keep each producer blocking.

Primary proof files:
- `.github/workflows/ci.yml`
- `scripts/security/evidence/write-platform-security-evidence.mjs`
- `scripts/security/config/security-policy.json`
- `platform-security-evidence-<GITHUB_SHA>` workflow artifact

## Python pip-audit

Job ID:
- `ci.yml::python-dependency-audit`

Purpose:
- Audit the complete pinned Python dependency graph for known vulnerabilities and preserve machine-readable results.

Proves:
- The hash-locked `ml-inference-service/requirements.txt` package set was audited by the verified `pip-audit` 2.10.1 CLI.
- A clean scan has valid JSON covering every pinned package; detected vulnerabilities and scanner/report failures fail the job.
- The scanner is installed in an isolated temporary virtual environment and does not modify runtime requirements.

Does not prove:
- Python runtime image or OS package safety, source-code correctness, or model artifact integrity.

Execution:
- Installs the official PyPI wheel after verifying its published SHA-256, then runs JSON output with `--require-hashes`, `--no-deps`, `--disable-pip`, and `--strict`.

Required for merge:
- Yes

Primary proof files:
- `ml-inference-service/requirements.txt`
- `scripts/security/sbom/install-pinned-pip-audit.mjs` via `pip-audit-install`
- `scripts/security/sbom/run-pip-audit.mjs` via `pip-dependency-audit`
- `scripts/security/sbom/run-pip-audit.test.mjs`
- `target/security/pip-audit.json` uploaded as `pip-audit-<GITHUB_SHA>`

Failure meaning:
- A vulnerability was found, a pinned package was not covered, the scanner did not execute successfully, or its JSON evidence was missing or invalid.

## Frontend Build

Purpose:
- Prove baseline Analyst Console install, authority generation, tests, and build.

Proves:
- Frontend dependencies install, generated authority constants are current, Vitest baseline passes, and Vite builds.

Does not prove:
- Branch-specific FDP-50 through FDP-53 architecture gates or backend authorization.

Required for merge:
- Yes

Primary proof files:
- `analyst-console-ui/package.json`
- `analyst-console-ui/src`
- `scripts/generate-frontend-authorities.mjs`

Related FDP branches:
- FDP-46
- FDP-47
- FDP-48
- FDP-50
- FDP-51
- FDP-52
- FDP-53

Candidate for consolidation:
- No
- Rationale: It is the general frontend baseline; branch-specific proof remains explicit in the architecture gate.

## Frontend npm Audit

Job ID:
- `frontend-dependency-audit`

Purpose:
- Audit the Analyst Console production and development dependency graph for high or critical npm advisories.

Proves:
- `npm audit --audit-level=high` evaluated the dependency graph represented by the checked-in npm lockfile.
- The machine-readable npm audit response is retained even when the policy command fails.

Does not prove:
- Frontend runtime behavior, backend dependencies, container image packages, or vulnerabilities below the configured high threshold.

Required for merge:
- Yes

Primary proof files:
- `analyst-console-ui/package-lock.json`
- `.github/workflows/ci.yml`
- `target/security/npm-audit.json` uploaded as `npm-audit-<GITHUB_SHA>`

Failure meaning:
- The audit command found a high or critical advisory, could not complete, or did not produce its report.

## FDP-46 Fraud Case Work Queue UI

Replaced by:
- `Frontend Build`
- `Analyst Console Product Gate`

Purpose:
- Former standalone fraud-case work queue UI job.

Proves:
- Now proved by the required `Frontend Build` job, plus the FDP-46/FDP-47 skip guard and focused frontend tests inside `Analyst Console Product Gate`.

Does not prove:
- Backend read-model correctness or later workspace runtime boundaries.

Required for merge:
- Yes

Primary proof files:
- `analyst-console-ui/src/components/FraudCaseWorkQueuePanel.test.tsx`
- `analyst-console-ui/src/fraudCases/workQueueState.test.ts`
- `analyst-console-ui/src/pages/AlertsListPage.test.tsx`

Related FDP branches:
- FDP-46

Candidate for consolidation:
- Yes
- Rationale: The full frontend test/build baseline already runs in `Frontend Build`; keeping a second standalone FDP-46 UI job repeated setup without adding stronger proof.

## FDP-46 Scored Transaction Filtering

Replaced by:
- `Analyst Console Product Gate`

Purpose:
- Former standalone backend scored-transaction filtering and audit job.

Proves:
- Now proved by the `Run FDP-46 backend search and audit tests` and `Verify FDP-46 backend test reports` sections of `Analyst Console Product Gate`.

Does not prove:
- Frontend filter UX or workspace runtime behavior.

Required for merge:
- Yes

Primary proof files:
- `alert-service/src/test/java/**/ScoredTransaction*Test.java`

Related FDP branches:
- FDP-46

Candidate for consolidation:
- Yes
- Rationale: It shares ownership and merge meaning with the analyst console product proof, while staying separate from frontend architecture and release governance gates.

## FDP-28 Docker Integration Proof

Purpose:
- Prove Docker-backed integration tests for the earlier platform baseline.

Proves:
- FDP-28 Testcontainers-backed proof suite executes.

Does not prove:
- Compose production stack build, frontend architecture boundaries, or release governance.

Required for merge:
- Yes

Primary proof files:
- `alert-service/src/test/java/**/failure/*IntegrationTest.java`
- `alert-service/src/test/java/**/regulated/*IntegrationTest.java`
- `.github/workflows/ci.yml`

Related FDP branches:
- FDP-28

Candidate for consolidation:
- No
- Rationale: Docker-backed backend integration failures need direct visibility.

## FDP-35 Production Readiness Proof

Purpose:
- Prove the FDP-35 regulated mutation readiness suite.

Proves:
- FDP-35 backend proof tests run and reports are uploaded.

Does not prove:
- External deployment enforcement, enterprise IAM, or frontend runtime state.

Required for merge:
- Yes

Primary proof files:
- `alert-service/src/test/java/**/RegulatedMutation*Test.java`
- `alert-service/src/test/java/**/RegulatedMutation*E2ETest.java`
- `docs/testing/regulated_mutation_readiness_proof.md`

Related FDP branches:
- FDP-35

Candidate for consolidation:
- No
- Rationale: Regulated mutation readiness proof should stay isolated from UI and docs jobs.

## Analyst Console Product Gate

Purpose:
- Prove FDP-46 scored-transaction filtering/audit coverage and FDP-47 analyst console summary UX in one product-domain gate.

Proves:
- FDP-46 backend search/audit tests execute and JUnit reports contain required classes.
- FDP-47 backend and frontend summary tests execute and the UI builds.
- FDP-46/FDP-47 skip guards still run before tests.

Does not prove:
- Workspace runtime provider ownership or API client boundary hardening introduced later.

Required for merge:
- Yes

Primary proof files:
- `analyst-console-ui/src/App.test.tsx`
- `analyst-console-ui/src/pages/AlertsListPage.test.tsx`
- `analyst-console-ui/src/components/FraudCaseWorkQueuePanel.test.tsx`
- `alert-service/src/test/java/**/ScoredTransaction*Test.java`
- `alert-service/src/test/java/**/FraudCaseWorkQueueSummaryContractTest.java`
- `scripts/ci/verify-junit-reports.mjs`

Related FDP branches:
- FDP-46
- FDP-47

Candidate for consolidation:
- No
- Rationale: It is already the consolidated analyst console product gate and should stay separate from FDP-50 through FDP-53 architecture proof.

## FDP-48 BFF Session & Request Lifecycle

Purpose:
- Prove BFF session/request lifecycle behavior and frontend lifecycle tests.

Proves:
- BFF backend security tests, frontend lifecycle tests, API boundary guard, and report verification execute.

Does not prove:
- FDP-50 runtime API client replacement or later workspace decomposition.

Required for merge:
- Yes

Primary proof files:
- `alert-service/src/test/java/**/Bff*Test.java`
- `analyst-console-ui/src/auth/authProvider.test.ts`
- `scripts/check-fdp48-api-client-boundary.mjs`

Related FDP branches:
- FDP-48

Candidate for consolidation:
- No
- Rationale: It spans backend BFF security and frontend lifecycle, with different ownership than the architecture gate.

## Security Route Boundary

Purpose:
- Prove security route ownership, matcher order, API client boundary, and route fallback guardrails.

Proves:
- Backend route tests, frontend API boundary tests, grep guardrails, and report verification execute.

Does not prove:
- FDP-50 through FDP-53 workspace runtime behavior or production IAM hardening.

Required for merge:
- Yes

Primary proof files:
- `alert-service/src/test/java/com/frauddetection/alert/security/config/*`
- `analyst-console-ui/src/api/apiClientBoundary.test.ts`
- `scripts/check-auth-sensitive-api-boundary.mjs`

Related FDP branches:
- Security route boundary

Candidate for consolidation:
- No
- Rationale: Security route boundary failures should not be hidden inside a generic frontend job.

## FDP-54 CI Docs Governance

Purpose:
- Prove FDP-54 documentation and CI evidence tooling stays coherent.

Proves:
- Shared scope helper smoke checks pass.
- Documentation overclaim guard passes.
- Current workflow jobs are represented in `docs/ci_evidence_map.md`.

Does not prove:
- Runtime frontend behavior, backend authorization, or Docker build behavior.

Required for merge:
- Yes

Primary proof files:
- `scripts/check-scope-guard-helpers-smoke.mjs`
- `scripts/check-doc-overclaims.mjs`
- `scripts/compare-ci-jobs.mjs`
- `docs/ci_evidence_map.md`

Related FDP branches:
- FDP-54

Candidate for consolidation:
- No
- Rationale: It is lightweight docs/tooling governance with different failure output.

## Analyst Console Frontend Architecture Gate

Purpose:
- Replace the individual frontend architecture jobs, including analyst workspace detail UX, with one merge-blocking job that keeps separate proof sections.

Proves:
- API client boundary tests and guards run.
- Workspace runtime provider tests and scope guard run.
- Analyst workspace detail UX tests and scope guard run.
- Workspace runtime ownership tests and scope guard run.
- Full frontend build runs after the architecture test sections.

Does not prove:
- Backend authorization enforcement, backend mutation semantics, Docker compose stack behavior, or enterprise IAM.

Required for merge:
- Yes

Primary proof files:
- `analyst-console-ui/src/api/apiClientBoundary.test.ts`
- `analyst-console-ui/src/workspace/WorkspaceRuntimeProvider.test.tsx`
- `analyst-console-ui/src/workspace/WorkspaceDetailRouter.test.tsx`
- `analyst-console-ui/src/workspace/WorkspaceRuntimes.test.tsx`
- `scripts/check-api-client-boundary.mjs`
- `scripts/check-api-client-scope.mjs`
- `scripts/check-workspace-runtime-scope.mjs`
- `scripts/check-workspace-detail-scope.mjs`
- `scripts/check-workspace-runtime-ownership-scope.mjs`

Related FDP branches:
- FDP-50
- FDP-51
- FDP-52
- FDP-53
- FDP-54

Candidate for consolidation:
- No
- Rationale: This is the consolidated job. Further consolidation would reduce failure diagnosability.

## Frontend API Client Runtime Boundary

Replaced by:
- Analyst Console Frontend Architecture Gate

Purpose:
- Former standalone frontend API client runtime boundary job.

Proves:
- Now proved by the `API client boundary` section of `Analyst Console Frontend Architecture Gate`.

Does not prove:
- Backend authorization or later workspace ownership behavior by itself.

Required for merge:
- Yes, through replacement job

Primary proof files:
- `analyst-console-ui/src/api/apiClientBoundary.test.ts`
- `scripts/check-api-client-boundary.mjs`
- `scripts/check-api-client-scope.mjs`

Related FDP branches:
- FDP-50
- FDP-54

Candidate for consolidation:
- Yes
- Rationale: Implemented by FDP-54 with the same tests, guards, and report verification inside one architecture gate.

## Analyst Console Workspace Runtime

Replaced by:
- Analyst Console Frontend Architecture Gate

Purpose:
- Former standalone workspace runtime provider job.

Proves:
- Now proved by the `Workspace runtime provider` section of `Analyst Console Frontend Architecture Gate`.

Does not prove:
- Backend authorization, workspace detail, or runtime ownership behavior by itself.

Required for merge:
- Yes, through replacement job

Primary proof files:
- `analyst-console-ui/src/workspace/WorkspaceRuntimeProvider.test.tsx`
- `scripts/check-workspace-runtime-scope.mjs`

Related FDP branches:
- FDP-51
- FDP-54

Candidate for consolidation:
- Yes
- Rationale: Implemented by FDP-54 with preserved tests, scope guard, and report verification.

## Analyst Workspace Detail UX

Replaced by:
- Analyst Console Frontend Architecture Gate

Purpose:
- Former standalone analyst workspace split and detail UX job.

Proves:
- Now proved by the `Analyst workspace detail UX` section of `Analyst Console Frontend Architecture Gate`.

Does not prove:
- Backend mutation rollback behavior or authorization enforcement.

Required for merge:
- Yes, through replacement job

Primary proof files:
- `analyst-console-ui/src/workspace/WorkspaceDetailRouter.test.tsx`
- `analyst-console-ui/src/components/DetailHeader.test.tsx`
- `analyst-console-ui/src/utils/idempotencyKey.test.ts`
- `scripts/check-workspace-detail-scope.mjs`

Related FDP branches:
- FDP-52
- FDP-54

Candidate for consolidation:
- Yes
- Rationale: Implemented by FDP-54 with preserved test report checks and scope guard.

## Workspace Runtime Ownership

Replaced by:
- Analyst Console Frontend Architecture Gate

Purpose:
- Former standalone workspace runtime ownership job.

Proves:
- Now proved by the `Workspace runtime ownership` section of `Analyst Console Frontend Architecture Gate`.

Does not prove:
- Backend endpoint behavior, new auth modes, or product workflow changes.

Required for merge:
- Yes, through replacement job

Primary proof files:
- `analyst-console-ui/src/workspace/WorkspaceRouteRegistry.test.tsx`
- `analyst-console-ui/src/workspace/WorkspaceRuntimes.test.tsx`
- `scripts/check-workspace-runtime-ownership-scope.mjs`

Related FDP branches:
- FDP-53
- FDP-54

Candidate for consolidation:
- Yes
- Rationale: Implemented by FDP-54 with preserved runtime ownership tests, guards, and report verification.

## FDP-36 Real Alert-Service Kill Proof

Purpose:
- Prove real alert-service process kill/restart chaos scenarios.

Proves:
- FDP-36 chaos tests execute and proof summary artifacts are generated.

Does not prove:
- Production image behavior, frontend architecture, or release governance.

Required for merge:
- Yes

Primary proof files:
- `alert-service/src/test/java/**/RegulatedMutationRealAlertService*IT.java`
- `docs/testing/fdp_36_real_chaos_proof.md`

Related FDP branches:
- FDP-36

Candidate for consolidation:
- No
- Rationale: Chaos proof needs clear standalone output.

## FDP-37 Production Image Chaos Proof

Purpose:
- Prove FDP-37 production-image chaos evidence pack generation and checks.

Proves:
- Production-like alert-service image builds, chaos suite executes, proof artifacts are verified, and reports are packaged as a single archive.

Does not prove:
- FDP-50 through FDP-53 frontend architecture, release promotion, or enterprise IAM.

Required for merge:
- Yes

Primary proof files:
- `alert-service/src/test/java/**/RegulatedMutationProductionImage*IT.java`
- `alert-service/src/test/java/**/RegulatedMutationProductionImage*Test.java`
- `docs/testing/fdp_37_production_image_chaos_proof.md`
- `.github/workflows/ci.yml`

Related FDP branches:
- FDP-37

Candidate for consolidation:
- No
- Rationale: Image chaos artifacts and upload behavior are specialized.

## Regulated Mutation Regression Gate

Purpose:
- Prove core regulated mutation regression scenarios.

Proves:
- Required regulated mutation tests execute under Maven.

Does not prove:
- Frontend runtime behavior, branch docs, or external platform controls.

Required for merge:
- Yes

Primary proof files:
- `alert-service/src/test/java/**/RegulatedMutation*Test.java`
- `docs/testing/regulated_mutation_readiness_proof.md`

Related FDP branches:
- FDP-29
- FDP-35

Candidate for consolidation:
- No
- Rationale: This is a core mutation safety gate and must remain visible.

## FDP-38 Live Runtime Checkpoint Chaos Proof

Purpose:
- Prove FDP-38 live runtime checkpoint fixture chaos behavior.

Proves:
- FDP-38 chaos tests, evidence files, and artifact checks execute.

Does not prove:
- Production image live proof or frontend architecture behavior.

Required for merge:
- Yes

Primary proof files:
- `alert-service/src/test/java/**/RegulatedMutationLiveCheckpoint*IT.java`
- `docs/testing/fdp_38_live_runtime_checkpoint_proof.md`

Related FDP branches:
- FDP-38

Candidate for consolidation:
- No
- Rationale: Chaos evidence and limitation checks have separate review value.

## FDP-39 Release Governance Gate

Purpose:
- Prove release governance readiness artifacts and limitation checks.

Proves:
- FDP-39 governance artifacts, tests, and forbidden-claim checks execute.

Does not prove:
- Platform branch protection enforcement or frontend runtime behavior.

Required for merge:
- Yes

Primary proof files:
- `docs/release/fdp_39_*`
- `alert-service/src/test/java/**/ReleaseGovernance*Test.java`
- `alert-service/src/test/java/**/RegulatedMutationReleaseImageSeparationTest.java`
- `alert-service/src/test/java/**/FixtureDockerfileMustNotBeUsedByReleaseWorkflowTest.java`
- `.github/workflows/ci.yml`

Related FDP branches:
- FDP-39

Candidate for consolidation:
- No
- Rationale: Release governance has compliance meaning and should stay separate.

## Aggregate FDP-37/38/39 image scan evidence

Job ID:
- `fdp-image-scan-evidence`

Purpose:
- Require complete scan and SBOM evidence for production-like, test-fixture, and release images used by the FDP-37, FDP-38, and FDP-39 CI jobs.

Proves:
- The three image-producing jobs completed successfully and all four expected artifacts for the tested Git SHA were uploaded.
- The scanned image reference, Buildx manifest digest, local image config digest, and `linux/amd64` platform agree with the workflow inventory.
- Registry-backed images include the source index or manifest identity and the selected platform manifest digest, whose config digest must match the locally scanned image.
- Each artifact contains a Trivy JSON report for the expected image reference whose reported image config ID matches Docker inspection, with no HIGH or CRITICAL finding, plus a populated CycloneDX image SBOM bound to that identity.
- Image SBOMs are generated with Syft `v1.57.2`, the current signed upstream release selected for this branch.

Does not prove:
- Vulnerability absence below the configured HIGH/CRITICAL policy, registry signature verification, provenance attestation, or production deployment identity.

Required for merge:
- Yes

Primary proof files:
- `.github/workflows/ci.yml`
- `.github/actions/scan-built-image/action.yml`
- `scripts/security/run-security-gate.mjs image-inventory`
- `scripts/security/evidence/check-image-scan-coverage.test.mjs`
- `scripts/security/evidence/inspect-pinned-image-platform.mjs`
- `scripts/security/run-security-gate.mjs image-evidence`
- `image-scan-validation-<GITHUB_SHA>` or `fdp-image-scan-validation-<GITHUB_SHA>` workflow artifact

Related FDP branches:
- FDP-37
- FDP-38
- FDP-39

Candidate for consolidation:
- No
- Rationale: This is the explicit fail-closed evidence gate for distinct images built by the three existing required CI proofs.

## FDP-40 Release Controls

Purpose:
- Prove FDP-40 release control artifacts and readiness-only checks.

Proves:
- Manifest, attestation, evidence verification, cosign readiness mode, and FDP-40 tests execute.

Does not prove:
- External platform enforcement, actual signing enforcement, registry immutability enforcement, or frontend architecture.

Required for merge:
- Yes

Primary proof files:
- `docs/release/fdp_40_*`
- `scripts/fdp40-*.sh`
- `alert-service/src/test/java/**/ReleaseControl*Test.java`
- `alert-service/src/test/java/**/ReleaseEvidence*Test.java`
- `alert-service/src/test/java/**/ReleaseManifestValidationTest.java`

Related FDP branches:
- FDP-40

Candidate for consolidation:
- No
- Rationale: Release controls have separate ownership and should not be combined with docs simplification.

## Docker Compose Build

Purpose:
- Prove the recommended local security demonstration configuration validates and application images build.

Proves:
- Compose config with the local configuration fixture, generated local service-identity material, dev exposure layer, OIDC, service identity mTLS, trust-authority JWT, and application container hardening overlays is syntactically valid and images build.

Does not prove:
- Runtime health, enterprise IAM, or every service-to-service request path.

Required for merge:
- Yes

Primary proof files:
- `deployment/.env.example`
- `Makefile`
- `scripts/bootstrap-local-fixtures.sh`
- `scripts/security/run-security-gate.mjs committed-private-key-check`
- `deployment/docker-compose.yml`
- `deployment/docker-compose.dev.yml`
- `deployment/docker-compose.oidc.yml`
- `deployment/docker-compose.service-identity-mtls.yml`
- `deployment/docker-compose.trust-authority-jwt.yml`
- `deployment/docker-compose.hardened.yml`

Supplementary Docker Compose workflow proof:
- `Repository Secret Gate` fails when tracked files contain private-key names or PEM private-key blocks; generated local fixture material is not scanned out of existence by suppression.
- `Resolved Compose Security Assertions` in `.github/workflows/docker-compose-ci.yml` verifies that overlay resolution keeps host publication localhost-only, leaves Ollama opt-in, and resolves the documented mTLS, OIDC/BFF, trust-authority JWT signing and application-container hardening controls.
- `Runtime Smoke / default dev without AI`, `Runtime Smoke / app hardening` and `Runtime Smoke / full security hardened` boot their documented local paths without Ollama; the complete path bootstraps generated identity material and verifies UI, alert readiness and CA-validated ML HTTPS health under OIDC, mTLS, trust-authority JWT and application hardening overlays. Failure output identifies service health transitions, bounded service log tails and the failed container inspection without printing private-key contents.
- `Demo Fixture Guard Tests` proves generic `docker` and unmarked `test` profiles reject committed demo-secret patterns while explicitly marked fixture tests remain possible.
- `Repository High/Critical Vulnerability Gate` blocks merge on fixed, known `HIGH` or `CRITICAL` repository filesystem vulnerabilities.
- `Repository Vulnerability SARIF Upload` records `LOW`, `MEDIUM`, `HIGH` and `CRITICAL` filesystem vulnerability visibility in Code Scanning without making `LOW` or `MEDIUM` findings merge-blocking by itself; it is not production image provenance.
- `ci.yml::compose-ci` calls the Docker Compose reusable workflow in the same run; its 26-image validator and `fdp-image-scan-evidence` validate the 26 inventory images and four FDP-37/38/39 images before `platform-security-gate` publishes one decision.
- `.github/workflows/sbom.yml` is called as a reusable workflow by CI; it no longer creates an independent run with separate artifacts or check names.
- Remaining supply-chain follow-ups include SLSA/provenance attestations, signed images and automated dependency update policy.
- The dependency remediation moves the backend to Spring Boot `3.5.14`, a public supported line used to pick up the fixed Spring Security generation required by the critical vulnerability scan; the normal test and runtime evidence remains required for compatibility.
- These supplementary jobs do not prove production IAM, external secret management, production deployment hardening, or optional AI model runtime behavior.

Supplementary proof files:
- `.github/workflows/docker-compose-ci.yml`
- `scripts/check-compose-security-config.mjs`
- `scripts/security/run-security-gate.mjs image-inventory`
- `scripts/security/evidence/inspect-pinned-image-platform.mjs`
- `scripts/security/run-security-gate.mjs image-evidence`
- `scripts/ci/compose-runtime-smoke.sh`
- `deployment/docker-compose.ai.yml`

Related FDP branches:
- FDP-28
- FDP-37
- FDP-39
- FDP-40
- FDP-50
- FDP-51
- FDP-52
- FDP-53

Candidate for consolidation:
- No
- Rationale: Docker build proof is downstream of backend, frontend, chaos, release, and architecture gates.
