# Graph risk diagnostic candidate

**Status:** disabled, test-only candidate. No production grant issuer, Spring bean, route, writer/reader registration, or scorer registry entry exists.

## FDP-160 Engine Intelligence contract clarification

The current Engine Intelligence wire contract has one versionless canonical six-slot inventory, which includes the
`graph.primary` identity. That schema vocabulary does not register or execute the Graph candidate. The Graph slot must
report a truthful non-execution or unavailable status unless an independently approved future change enables a real
producer; no score, risk contribution, recommendation, alert, or decision authority is granted here. The FDP-159
implementation notes below preserve the state recorded at that earlier review date.

## FDP-159 implementation boundary (2026-12-15)

**G00 decision:** `TRACK A LIMITED TO TEST HARNESS`. This branch adds a bounded internal request/response contract and a test-scope HTTP composition, plus a transaction-detail presentation whose production state remains unavailable. It does not add a production Graph endpoint, resolver, grant issuer, live Graph query path, scorer bridge, or Engine Intelligence expansion. The test controller at `/__test/graph-investigations` exists only under `feature-enricher-service/src/test/java`; no production controller owns that path. The UI does not call it or perform a Graph fetch.

| Surface | Current supported behavior | Blocked or deferred behavior |
|---|---|---|
| Transaction detail | After the exact scored-occurrence detail is loaded, the console can show a read-only “Transaction connections” section. Runtime state is explicitly unavailable and performs no Graph request. | No live Graph result is presented in the application. |
| Investigation view | Positive, denied, incomplete, conflict, unavailable, and timeout presentations are exercised with synthetic component fixtures. The validated positive shape contains one root occurrence, one scoped-device pseudonym, one earlier occurrence, and two bounded edges. | Fixtures do not represent customer data and are not a production demo or authority source. |
| HTTP and JSON contract | Strict, bounded request/response codecs and the authorized request ordering are exercised by a test-only Spring MVC harness. The selection value is an untrusted hint; principal, grant, scope, and resolver are injected test seams. | The harness does not establish production authentication, purpose/audience, service identity, or an approved cross-service boundary. Its route is not shipped as a controller. |
| Signed Graph evidence | The retained owner Testcontainers test verifies signed, bounded retrospective association and owner conflict/outage behavior. `GraphInvestigationSignedCompositionIntegrationTest` additionally passes the actual signed reader result through exact request binding and the response codec in one live fixture session. | The HTTP harness is separate and uses injected seams; these tests do not establish a signed HTTP/browser-to-Mongo E2E, production authority, or a scorer bridge. |
| Scoring and public events | The versionless canonical Engine Intelligence schema includes a `graph.primary` slot; Graph remains outside the production scorer/runtime registry. | No Graph score, risk contribution, alert, recommendation, candidate execution, or automatic action is emitted. |
| Fraud cases | No case link is included. | Case integration is deferred until the case owner can resolve an exact scored occurrence without ambiguity under the same authorization boundary. |

The cross-store reads used by the existing test-only owner path are not atomic. A revocation after the final authority check can race with a read result; the result remains retrospective and must not be cached or described as scoring-time knowledge. This code review and any code merge do not grant production or legal authorization.

### External activation gates

Live access remains blocked until all of these are evidenced and independently approved: a lawful and documented investigation purpose; an owner-approved production grant issuer and exact-occurrence resolver; a least-privilege authenticated service boundary; approved retention, deletion, and expiry policy; deployment approval and independent security review; representative data-quality, latency, and resource evidence; and a live signed integration test that proves conflict and revocation handling through the actual production boundary. FDP-ME-095 readiness remains test-only, and this branch does not close the wider masterplan. The normative R2 source document was not present in the repository workspace during this review; this boundary follows the constraints recorded in the FDP-159 prompt pack and must be checked against R2 before institutional activation.

**Reviewed baseline:** `65a2c69964785b81135acedf35eb1b9e8b08bcbc` (2026-11-23). Its main CI, Docker Compose CI, and SBOM checks passed, but do not cover the current changes.

## Decision and trust boundary

The candidate may report only a retrospective, bounded association rooted at the exact transaction occurrence **B → scoped Device pseudonym D ← earlier occurrence A**. A positive requires independently verified signed Source, Device, coverage, and `INITIAL_RUN` evidence for both occurrences; current owner revalidation; an authorized principal and Graph grant; exact issuer, institution, source, epoch, identity version, Device key version, and time window; and an unchanged bounded Graph candidate set. `A.eventTime` must be strictly earlier than `B.eventTime`.

The candidate cannot infer fraud, customer identity, physical-device identity, global absence, low risk, or what was known at scoring time. Graph `admittedAt` and diagnostic read time establish neither scoring-time knowledge nor a shared atomic snapshot across Source, Device, Graph, and scorer stores. Any missing, stale, unavailable, denied, conflicting, revoked, expired, truncated, changed, or timed-out evidence produces a typed non-positive result with no partial witness.

`GraphRiskSignalEngine` remains package-private and outside the production scorer/runtime registry. A positive candidate diagnostic is only `DEGRADED` with unknown confidence; non-positive outcomes remain unavailable or typed failures. No Graph score, risk contribution, alert, or recommendation is emitted. The canonical Engine Intelligence schema has six slots and a 16,384-byte limit; the `graph.primary` slot is schema vocabulary, not execution evidence or admission. Evidence DTOs contain typed scoped references and bounded times, never raw Source/Device IDs, payloads, signatures, keys, or Mongo documents. Query-plan logs redact token and index-bound values.

## Server-owned limits and query shape

The reader enforces depth ≤2, nodes ≤128, edges ≤256, history rows ≤1,000, page size ≤100, window ≤30 days, and a five-second operation deadline. A configured depth below two denies the two-hop path before owner or DAO I/O. Mongo receives `min(limit, maxPageSize)` as its cursor batch size; this does not reduce the global result bound. The reader retains the `remainingEdges + 1` sentinel and rejects incomplete or overflowed candidate sets.

The authenticated Device-neighbor query binds exact scope, edge type, key version, lifecycle/as-of, and `[fromInclusive, untilExclusive)` event-time range. Planner evidence showed the reviewed index handled up to 16 `$or` branches as a bounded merge. Larger derived hub sets are split into chunks of at most 16 under one remaining-time budget and one global result sentinel. Each query sorts by Device token/key version and occurrence time/token; the complete result is reassembled in that order. The live Mongo planner regression asserts exact bounded index ranges, the selected `graph_device_neighbors` index, no `COLLSCAN` or blocking `SORT`, and measured keys/documents against this fixture's 48 matching candidates. These fixture counts are planner bounds, not a production latency or capacity claim.

## Implementation findings and evidence

All local commands below ran on Windows 11, Eclipse Adoptium Java 21.0.10+7-LTS, Docker Desktop 29.5.2, and the repository's cached Maven dependencies. Mongo tests used authenticated MongoDB 7.0 Testcontainers; the signed owner test also used Kafka 3.8.0.

| Finding and code location | Before | Repair, regression, command | Observed result |
|---|---|---|---|
| Signed scorer E2E lifecycle | An earlier scorer-to-Graph integration experiment was unstable and has been removed. | Do not restore or count the removed scorer E2E or its historical Surefire reports as current evidence. No `graph-signed-e2e` Maven profile or scorer test source exists in this checkout. The supported signed proof retained here is the owner-level Testcontainers test in `feature-enricher-service`. | The retained owner test passes independently; it proves signed bounded owner evidence and conflict/outage behavior, not a scorer bridge. Default production packaging is verified separately below. |
| Runtime isolation — `FraudEngineContractRuntimeIsolationTest.existingScoringRuntimeDoesNotWireSignalEngineFoundation` | Main CI reported one isolation failure: Graph candidate source was not in the narrow exception list. | Allowlisted only `GraphRiskSignalEngine.java`; asserted no Graph/scorer runtime wiring, no `graph.primary`, and no Spring stereotype on the package-private candidate. | Focused guard 14/14; full `common-events` Maven test command exits 0. |
| Two-hop depth fence — `GraphProjectionReader.readAuthorizedOccurrenceDeviceWitnesses` | A configured `maxDepth=1` still allowed the two-hop method to read. | Check depth after principal/scope/grant decisions and before owner/DAO I/O. | 21/21 two-hop and 13/13 one-hop reader tests. |
| Scoring boundary | An earlier scorer-to-Graph E2E experiment was unstable and was removed. | This branch keeps Graph investigation separate from scoring. The package-private Graph scorer classes remain unregistered, no Graph signal contributes to a score, and the final G06 diff does not modify scorer code. | No scorer-level Graph conflict/revocation proof is claimed for this checkout. The retained signed owner test is not scorer evidence. |
| Dense Mongo access — `MongoGraphProjectionStore.findDeviceOccurrenceNeighbors`, `deviceNeighborFilter` | Multi-hub planner evidence did not cover the maximum root-derived hub shape. | Authenticated Mongo `explain(EXECUTION_STATS)` uses the production filter/sort/index/limit/batch/time path and chunks at 16; test asserts bounded index ranges. | MongoDB 7.0: 2 hubs returned/docs/keys = 6/6/6; 16 = 48/48/48; 127 used 8 chunks, aggregate = 48/48/48. All selected `graph_device_neighbors`, with no `COLLSCAN` or blocking `SORT`. The 127-hub case is planner-only, not a positive witness under the node ceiling. |
| Dense storage bounds — `MongoGraphProjectionStoreIntegrationTest` | Node ceiling, edge sentinel, and dense authenticated Mongo boundaries lacked a complete separation. | Authenticated Graph reader/store with an explicitly synthetic owner authority tests 126/127/255/256/257 prior rows and 256 versus 257 eligible edges. | Class 23/23; boundary outcomes fail closed with no partial witness. Signed-owner evidence is covered separately. |
| Cursor and query bounds — `GraphProjectionDao`, `GraphProjectionReader`, `MongoGraphProjectionStore` | Mongo cursor batch used the default page size instead of a stricter configured limit. | Pass the effective page ceiling through all initial and repeated snapshots; command-listener test covers `find` and `getMore` at 1/10/100. | Six repeated `find` commands honor each batch size; at size 1 all six `getMore` commands also use 1. Schema/planner class 18/18 after index-bound assertions. |
| Documentation accuracy — this ADR and the Graph boundary document | Earlier text described separate scorer/owner proofs as the final evidence and duplicated implementation history. | Corrected the existing documents and retained the current architecture boundary and reproducible local measurements. | Required CI must run against the exact submitted commit. Baseline runs and local working-tree checks do not establish final branch status. |

### Executed Maven commands

The following focused and package commands completed with exit code 0. `-Dmaven.test.skip=true package` and `-DskipTests package` are the CI packaging regressions; no full Maven `verify` was run.

```powershell
# Targeted Graph reader, schema, store, and signed-owner tests
mvn.cmd --% -Dmaven.repo.local=C:\Users\mpods\IdeaProjects\fraud-detection-platform\.m2repo -B -ntp -q -pl feature-enricher-service -am -Dtest=GraphProjectionReaderTest,GraphProjectionReaderTwoHopTest,GraphProjectionSchemaIntegrationTest,MongoGraphProjectionStoreIntegrationTest,SignedGraphTwoHopAuthorityIntegrationTest -Dsurefire.failIfNoSpecifiedTests=false test
# Planner-bound assertion rerun
mvn.cmd --% -Dmaven.repo.local=C:\Users\mpods\IdeaProjects\fraud-detection-platform\.m2repo -B -ntp -q -pl feature-enricher-service -am -Dtest=GraphProjectionSchemaIntegrationTest -Dsurefire.failIfNoSpecifiedTests=false test
# Scorer freshness and policy contracts
mvn.cmd --% -Dmaven.repo.local=C:\Users\mpods\IdeaProjects\fraud-detection-platform\.m2repo -B -ntp -q -pl fraud-scoring-service -am -Dtest=GraphRiskSignalEngineTest,GraphRiskEvidenceAccessTest,GraphRiskDiagnosticPolicyTest -Dsurefire.failIfNoSpecifiedTests=false test
# Isolated runtime guard
mvn.cmd --% -Dmaven.repo.local=C:\Users\mpods\IdeaProjects\fraud-detection-platform\.m2repo -B -ntp -q -pl common-events -am -Dtest=FraudEngineContractRuntimeIsolationTest -Dsurefire.failIfNoSpecifiedTests=false test
# Complete common-events module tests
mvn.cmd --% -Dmaven.repo.local=C:\Users\mpods\IdeaProjects\fraud-detection-platform\.m2repo -B -ntp -q -pl common-events -am test
# Scoring package mode without test compilation
mvn.cmd --% -Dmaven.repo.local=C:\Users\mpods\IdeaProjects\fraud-detection-platform\.m2repo -B -ntp -q -pl fraud-scoring-service -am -Dmaven.test.skip=true package
# Enricher package mode without test compilation
mvn.cmd --% -Dmaven.repo.local=C:\Users\mpods\IdeaProjects\fraud-detection-platform\.m2repo -B -ntp -q -pl feature-enricher-service -am -Dmaven.test.skip=true package
# Scorer package with test compilation
mvn.cmd --% -Dmaven.repo.local=C:\Users\mpods\IdeaProjects\fraud-detection-platform\.m2repo -B -ntp -q -pl fraud-scoring-service -am -DskipTests package
```

The scored-runtime isolation regression was 14/14. The first Graph/Mongo batch was 76/76 across the five selected classes; the schema/planner class was rerun after adding the explicit index-bound assertions and passed 18/18. Scorer contracts passed 22/22. The signed owner vertical passed 1/1. Test reports are generated under the modules' ignored `target/surefire-reports` directories.

## Latest local verification

These local measurements used Windows 11, Java 21.0.10, Maven 3.9.14, Docker Desktop 29.5.2, and authenticated MongoDB 7.0.31 Testcontainers. The Mongo replica set had one member and no Docker CPU or memory quota. Measurements are local test evidence only, not an SLO or production capacity estimate.

| Finding | Implementation and test | Local result |
|---|---|---|
| Signed Graph owner evidence | `SignedGraphTwoHopAuthorityIntegrationTest.freshOwnerReadRejectsConflictAfterPriorPositiveReadAndSurvivesTransientOutage`; authenticated signed Source/Device/Kafka owner evidence is read through the Graph owner test facade. | Current report: 1/1 passed. It asserts a bounded retrospective positive, fail-closed owner outage, recovery, and a conflicting owner read with no positive prior occurrence. This test does not invoke or validate the scorer. |
| Dense one-hub bounds | `MongoGraphProjectionWorkloadTest.singleHubDenseTwoHopMeasuresVerifiedAndTruncatedBounds`; synthetic in-memory owner, authenticated Mongo writer/reader, one exact scoped Device hub, 10 warmups and 100 measured reads per degree. | 100 priors verified 100/100; 500 and 1,000 priors truncated 100/100 with empty witnesses. The production query plan selected `graph_device_neighbors` and had no `COLLSCAN` or blocking `SORT`. Detailed data is below. |
| Five-second owner read cutoff | `PrivateDeviceDiagnosticReaderIntegrationTest.graphOwnerMongoStallsAtDeviceSourceAndInitialScoreStagesRespectOneDeadline`; authenticated Mongo `failCommand` stalls Device, Source, and initial-score reads for 8 seconds. | 1/1, 0 skipped. Caller returned `DEADLINE_EXCEEDED` after 5,004 / 5,002 / 5,010 ms, with 1 / 5 / 15 Mongo read commands. The owner worker pool is capped at 8, uses a synchronous no-queue handoff, and drained after failpoint release. A synchronous Mongo call may continue occupying a bounded worker until the driver/server releases it; cancellation does not prove immediate server-side cancellation. |

Dense one-hub workload details (100 samples per row; command counts and returned documents cover those 100 reads; explain counts are per query):

| Eligible priors / hub degree | Edges / nodes | Outcome | p50 / p95 / p99 ms | `find` / `getMore` / returned docs | Explain docs / keys / rows | Max docs per read |
|---:|---:|---|---:|---:|---:|---:|
| 100 | 101 / 102 | `VERIFIED_BOUNDED`, 100/100 | 31.151 / 36.340 / 39.234 | 600 / 300 / 30,300 | 100 / 100 / 100 | 303 |
| 500 | 501 / 502 | `TRUNCATED_UNVERIFIED`, 0/100 positive | 15.794 / 19.751 / 20.661 | 200 / 200 / 25,700 | 257 / 257 / 257 | 257 |
| 1,000 | 1,001 / 1,002 | `TRUNCATED_UNVERIFIED`, 0/100 positive | 15.667 / 21.561 / 24.578 | 200 / 200 / 25,700 | 257 / 257 / 257 | 257 |

The dense test command was:

```text
mvn -B -o "-Dmaven.repo.local=$PWD\.m2repo" -pl feature-enricher-service -am "-Dtest=MongoGraphProjectionWorkloadTest#singleHubDenseTwoHopMeasuresVerifiedAndTruncatedBounds" "-Dgraph.twoHop.denseBenchmark=true" "-Dbenchmark.maven.version=3.9.14" "-Dsurefire.failIfNoSpecifiedTests=false" test
```

The stall regression command was:

```text
mvn -B -o "-Dmaven.repo.local=$PWD\.m2repo" -pl feature-enricher-service -am "-Dtest=PrivateDeviceDiagnosticReaderIntegrationTest#graphOwnerMongoStallsAtDeviceSourceAndInitialScoreStagesRespectOneDeadline" "-Dsurefire.failIfNoSpecifiedTests=false" test
```

The unstable signed scorer E2E and its proposed opt-in profile were removed; neither exists in the current POMs or source tree. Historical reports for that removed test are not current verification. The retained signed owner test remains under `feature-enricher-service` test sources and is excluded from production packaging. No production Graph HTTP endpoint, runtime Graph reader/writer bean, grant issuer, route, consumer, scorer registration, score, or Engine Intelligence producer activation is introduced.

```text
# Signed owner-level Graph integration (one test, passed; no scorer invocation)
mvn -B -o "-Dmaven.repo.local=$PWD\.m2repo" -pl feature-enricher-service -am "-Dtest=SignedGraphTwoHopAuthorityIntegrationTest" "-Dsurefire.failIfNoSpecifiedTests=false" test
# Default production package without test compilation
mvn -B -o "-Dmaven.repo.local=$PWD\.m2repo" -pl fraud-scoring-service,feature-enricher-service -am "-Dmaven.test.skip=true" package
# Default scorer package including test compilation
mvn -B -o "-Dmaven.repo.local=$PWD\.m2repo" -pl fraud-scoring-service -am -DskipTests package
```

## FDP-159 final local review evidence (2026-12-15)

These commands were run against the uncommitted working tree based on `466a2897828e4c2dd7caa666b8530d11f31a5821`. They are local evidence and do not replace required checks for the exact submitted commit.

| Boundary | Command / evidence | Result |
|---|---|---|
| Frontend regression | `npm.cmd test -- --reporter=default` | Exit 0; 135 files, 2,747 tests passed. |
| Frontend typecheck and production bundle | `npm.cmd run typecheck`; `npm.cmd run build` | Both exit 0. Build reports the existing `RiskIntelligenceGlobe` chunk above 500 kB; no globe implementation was changed. |
| Frontend authority and architecture guards | `check:authorities`, `check:workspace-api-client-boundary`, `check:auth-sensitive-api-boundary`, and all four `check:scope:*` scripts | All seven exit 0. |
| Security regression suite | `node scripts/security/run-security-regression-tests.mjs` | Exit 0; 352 JavaScript tests passed, 1 skipped by its existing platform condition, and 4 Python tests passed. |
| Graph contract, controller harness, reader boundary | `mvn -B -o "-Dmaven.repo.local=$PWD\.m2repo" -pl feature-enricher-service -am "-Dtest=GraphProjectionReaderTwoHopTest,GraphInvestigationContractTest,GraphInvestigationHttpHarnessTest" "-Dsurefire.failIfNoSpecifiedTests=false" test` | Exit 0; 53 tests, 0 failures/errors/skips. Confirms integer-valued contract-version parity and rejection of a two-hop witness under depth 1. |
| Signed owner proof | `SignedGraphTwoHopAuthorityIntegrationTest` with Testcontainers 2.0.5 and authenticated Mongo/Kafka fixtures | Exit 0; 1 test passed, 0 failures/errors/skips. The test proves owner-level behavior only; the removed scorer E2E is not claimed. |
| Full `feature-enricher-service` suite | `mvn -B -ntp -o -pl feature-enricher-service -am -Dsurefire.failIfNoSpecifiedTests=false test` | Surefire reported 483 tests, 2 failures, 0 errors, 10 skipped. The failures were signed Graph admission `OWNER_UNAVAILABLE` and the 1,000-row merchant coverage read returning `UNAVAILABLE`; the signed test log contained Mongo socket read timeouts. The Maven runner lost its final output, so its process exit code was not captured. |
| Isolated diagnostic rerun of both full-suite failures | Same reactor selector with `-Dtest=SignedGraphTwoHopAuthorityIntegrationTest#freshOwnerReadRejectsConflictAfterPriorPositiveReadAndSurvivesTransientOutage,MerchantVerifiedSourceAdmissionEndToEndIntegrationTest#verifiedReadsHaveBoundedMerchantCoverageQueriesForOneHundredAndOneThousandDistinctRows` | Exit 0; 2 tests passed, 0 failures/errors/skips, `BUILD SUCCESS`. This one isolated pass does not erase the full-suite failure or establish full-suite stability. |
| Removed scorer opt-in | The requested `graph-signed-e2e` profile and `GraphRiskSignalEngineSignedMongoE2ETest` source are absent because the user removed the unstable scorer E2E. | Not executed. Maven warned that the profile does not exist, then hit `Access is denied` reading a local Maven dependency during `source-persistence` compilation. No scorer test ran. The signed owner proof above is the retained supported integration test under G00. |
| Backend security route boundary | CI-selected authorization, route-ownership, matcher-order, deny-by-default, SPA fallback, BFF CSRF/session tests, and metrics guard | Exit 0; 110 tests passed, 0 failures/errors/skips. |
| Frontend API route boundary | CI-selected API client, auth provider, alerts, workspace reads, and fraud-case queue tests | Exit 0; 512 tests passed. |
| Default production package boundary | `mvn ... -pl feature-enricher-service -am -Dmaven.test.skip=true package`; inspected the resulting module JAR | Exit 0. The JAR contains the internal contract types but not `GraphInvestigationHttpHarnessTest`, test fixtures, or a Graph controller. No live route or runtime reader is registered. |

No browser screenshot of the fixture-only positive graph was captured during this review; component tests are not claimed as screenshot evidence. The production view remains unavailable and does not issue a Graph request. No full backend reactor verification, vulnerability scan/evidence aggregation, Docker Compose gate, or remote required CI run was completed against a commit containing this working tree. The merge gate therefore remains pending. The connected Google Drive source search was unavailable; the normative R2 document was not present locally, so this review used the scope constraints summarized in the FDP-159 prompt pack rather than claiming direct R2 verification.

### G06 review decisions

- **P0/P1:** No confirmed P0/P1 issue found in the reviewed local changes. This finding is limited to the inspected files and the executed tests; it is not a claim that final CI passed.
- **P2:** Capture an actual fixture-only browser screenshot and perform visual review before treating the presentation evidence as complete. Review the existing large globe chunk separately; it is outside this Graph investigation change.
- **Merge gate:** `NO-GO / PENDING` until the normative R2 source is available for direct comparison and required checks pass on the final submitted commit. No production activation is authorized by this code or its tests.

## FDP-159 remediation evidence (local, 2026-12-16)

This evidence is from the uncommitted FDP-159 working tree on Windows 11, Eclipse Adoptium Java 21.0.10, and Docker Desktop 29.5.2. It does not replace full-module or remote CI verification.

| Area | Command / executed path | Result |
|---|---|---|
| Java response corpus, query binding, and HTTP deadline harness | `mvn.cmd -B -ntp "-Dmaven.repo.local=$PWD\.m2repo" -pl feature-enricher-service -am "-Dtest=GraphInvestigationContractTest,GraphInvestigationContractCorpusTest,GraphInvestigationHttpHarnessTest" "-Dsurefire.failIfNoSpecifiedTests=false" test` | Exit 0; 25 tests, 0 failures/errors/skips. The 14 HTTP harness tests include a shared-deadline blocked-reader cutoff with late-positive discard, no-queue eight-worker saturation, interrupt handling, and exhaustion before Graph I/O. The controlled HTTP reader is a test seam, not a Mongo stall or production endpoint. |
| Signed live-fixture composition | `mvn.cmd -B -ntp "-Dmaven.repo.local=$PWD\.m2repo" -pl feature-enricher-service -am "-Dtest=GraphInvestigationSignedCompositionIntegrationTest,SignedGraphTwoHopAuthorityIntegrationTest" "-Dsurefire.failIfNoSpecifiedTests=false" test` | Exit 0; 2 tests, 0 failures/errors/skips. The new one-test composition reads genuine signed Source/Device/Kafka/`INITIAL_RUN`/Mongo evidence through the actual GraphProjectionReader, exact query binding, and response codec. In the same fixture session it verifies positive, owner outage, recovery, a request window excluding the signed prior occurrence, a same-time wrong-root rejection, and signed conflict. The existing owner test also passed. |
| Transaction detail state UX | `npm.cmd test -- --run src/graphInvestigation/GraphInvestigationWorkspace.test.tsx src/components/TransactionRiskIntelligencePanel.test.tsx` | Exit 0; 111 tests passed. `not-enabled` states that no search was performed; an attempted `unavailable` read says it could not be completed and makes no relationship claim. Normal detail remains without a Graph fetch. |
| TypeScript validation | `npm.cmd run typecheck` | Exit 0. |

The production detail still has no Graph fetch, endpoint, provider, or enabled result. The controlled HTTP deadline test uses a 750 ms test budget and a bounded test-only `SynchronousQueue` worker pool; synchronous Mongo I/O may outlive a caller timeout and continue occupying a bounded owner worker until the driver/server releases it. No hard real-time or immediate server cancellation guarantee is claimed.

### Test fixture lifecycle and stability follow-up (2026-12-16)

The focused follow-up found leaked Mongo clients in the test fixture lifecycle. `PrivateDeviceDiagnosticReaderIntegrationTest` creates `VerifiedDeviceAdmissionIntegrationTest` fixtures directly, so the latter's JUnit lifecycle callback does not run automatically. The fixture's owner, ledger, enricher, and source-reader clients were therefore left open after database cleanup. The private test also left `graphReaderFixture` clients and the source/score clients from its real Mongo failpoint test open. Under class-order execution this accumulated live connections and contributed to intermittent `OWNER_UNAVAILABLE` outcomes. These are test-only lifecycle changes; no production timeout, authority, or assertion was changed.

The private integration test now tracks clients it creates and closes them before dropping the per-test database. The shared fixture stores and closes its enricher client alongside its other clients. Two signed-owner tests no longer start an additional Graph projection MongoDB vertical fixture solely to repeat projection persistence/replay checks; those storage/lifecycle invariants remain in `MongoGraphProjectionStoreIntegrationTest`, while the signed tests retain owner admission, restart, revalidation, and revocation assertions. The resource leak is confirmed by source inspection. The affected class passed after cleanup, but this does not prove that the leak was the sole cause of every earlier `OWNER_UNAVAILABLE` observation.

| Area | Command / execution | Result |
|---|---|---|
| Full feature-enricher reactor before fixture lifecycle correction | `mvn.cmd -B -ntp -o -Dmaven.repo.local=C:\Users\mpods\IdeaProjects\fraud-detection-platform\.m2repo -pl feature-enricher-service -am -Dsurefire.failIfNoSpecifiedTests=false test` | Exit 1; 616 tests, 1 failure, 0 errors, 10 skipped. The failure was the C2 signed coverage extension test; its isolated rerun passed before that test was simplified to remove its nested Graph projection MongoDB container. The full reactor was not rerun after the correction. |
| Changed signed owner and coverage scenarios | Targeted selector for `deviceGraphBridgeRevalidatesSignedOwnerEvidenceAndExactInitialScoreAfterRestart`, `signedSourceRevocationRemainsDeniedAfterOwnerAdapterRestart`, and `signedDeviceRelationRemainsVerifiedAfterTwoCoverageExtensionsAndOwnerRestart` | Exit 0; 3 tests, 0 failures/errors/skips. |
| Real Mongo failpoint deadline | `mvn.cmd -B -ntp -o -Dmaven.repo.local=C:\Users\mpods\IdeaProjects\fraud-detection-platform\.m2repo -pl feature-enricher-service -Dtest=PrivateDeviceDiagnosticReaderIntegrationTest#graphOwnerMongoStallsAtDeviceSourceAndInitialScoreStagesRespectOneDeadline -Dsurefire.failIfNoSpecifiedTests=true test` | Exit 0; 1 test. Device, Source, and `INITIAL_RUN` score stalls each returned `DEADLINE_EXCEEDED` in 5,002–5,013 ms; no assertions or deadlines were relaxed. |
| Final affected private-device integration class | `mvn.cmd -B -ntp -o -Dmaven.repo.local=C:\Users\mpods\IdeaProjects\fraud-detection-platform\.m2repo -pl feature-enricher-service -Dtest=PrivateDeviceDiagnosticReaderIntegrationTest -Dsurefire.failIfNoSpecifiedTests=true test` | Exit 0; 24 tests, 0 failures, 0 errors, 1 existing skipped; 133.4 seconds. |
| Existing Graph Mongo projection integration class | Targeted combined run with the revised signed coverage test and `MongoGraphProjectionStoreIntegrationTest` | Exit 0; 24 tests, 0 failures/errors/skips (1 signed coverage test + 23 Graph store tests). |
| Full module and final branch checks | Not rerun after the lifecycle correction. | The 616-test reactor result above remains a failed pre-correction run; no full `feature-enricher-service` suite, full backend verification, security aggregation, Compose gate, or remote CI was completed on the final working tree. |

F06 remains open: no browser screenshot or visual/accessibility inspection of the synthetic verified graph was captured because browser automation was unavailable. The normative R2 document is still absent locally. The local class-level regression result does not make the PR mergeable; required final-head CI and the outstanding visual/R2 evidence remain pending.

## Activation gates

Keep this candidate disabled. Any future activation requires a production-owned grant and independently authorized live Graph read adapter, a live exact-context Graph-to-scorer integration test that proves fresh conflict/revocation behavior, reviewed latency and resource budgets under representative high-degree data, least-privilege runtime roles, and a successful CI run for the exact implementation commit. None of those production activation claims is established by this ADR.
