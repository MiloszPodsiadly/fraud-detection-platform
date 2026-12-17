# Current Engine Intelligence consumer readiness

Status: active current-contract inventory. This is not a rollout history and does not authorize final
decisioning, payment authorization, automatic approval, decline, or block.

## Current contract

Every current `TransactionScoredEvent` has outer `eventContractVersion=2`. Its optional nested
`EngineIntelligenceSummary` is explicitly versioned as v2 or expanded v3 and is limited to 16 KiB of serialized UTF-8.
The shipping producer remains v2. The v3 reader contract is exercised with shared synthetic fixtures only; Merchant and
Graph candidate entries in those fixtures do not indicate that either engine ran or is registered for production.
The v2 order is Rules, ML, optional Velocity, optional Device Risk (maximum four); v3 adds optional Merchant Risk and
Graph Risk after those identities (maximum six). The comparator remains `RULES_VS_ML` over Rules and ML only.

The exact ML evidence XOR remains independent of the nested summary. Missing, v1, and unknown nested versions are
rejected safely and boundedly. Unknown additive fields are tolerated only where the selected version explicitly allows
them; that tolerance never authorizes producer-side arbitrary fields or semantic reinterpretation.

## Current producer and consumer matrix

| Boundary | Current owner and behavior | Recovery / limitation |
| --- | --- | --- |
| Producer | `TransactionFraudScoringService` -> `TransactionScoredEventMapper` -> `KafkaTransactionScoredEventPublisher` | Diagnostic emission is disabled by default. When enabled through the reviewed flag, it publishes the bounded current summary without changing baseline Rules/ML decisions. |
| Wire boundaries | `JacksonKafkaSerializer<TransactionScoredEvent>` / `JacksonKafkaDeserializer<TransactionScoredEvent>` use `EngineIntelligenceKafkaPayloadBoundary` | Byte-oriented boundaries enforce the 16 KiB nested limit and duplicate-field rejection. Deserialization validates outer event v2 and version-specific nested v2/v3 identity, bounds, reason ownership, and exact-ML XOR. |
| Authoritative scored Kafka consumer | `TransactionScoredEventListener` | Strict full-event deserialization and baseline persistence remain the authoritative path; it neither repairs nor fabricates diagnostic evidence. |
| Baseline redrive | `TransactionScoredRedriveListener` on `transactions.redrive` | Disabled by default, requires original source coordinates, delegates to the sole baseline listener, and sends invalid recovery input to `transactions.quarantine`; it never replays to `transactions.scored`. |
| Engine Intelligence Kafka / redrive | `EngineIntelligenceProjectionEventListener`, `EngineIntelligencePendingProjectionService`, and `EngineIntelligenceRedriveListener` | The separate consumer group accepts valid nested v2/v3 events, retains the original summary version in durable pending work, uses bounded retry and `engine-intelligence.dead-letter`, and waits for the exact baseline occurrence. Projection-only redrive is disabled by default and cannot invoke baseline processing. |
| Alert projection / Mongo | `EngineIntelligenceProjectionService`, `EngineIntelligenceProjectionPolicy`, and `ScoringOccurrenceFingerprint` | Mongo stores bounded public projection data and the original nested `contractVersion` only when it belongs to the exact scored occurrence. The write fence rejects a changed version/body under the same authoritative occurrence; stale, malformed, or unavailable data cannot rewrite baseline alert state. |
| ML evidence / feedback / export | `MlPredictionEvidenceEventListener`, `MlPredictionEvidenceRedriveListener`, `MlPredictionEvidenceProjectionService`, and Engine Intelligence feedback-dataset export | Exact private ML evidence has its own consumer/recovery path. Export is bounded, authorized separately, and is not a scoring, training, or decisioning command. |
| REST / OpenAPI | alert-service Engine Intelligence read model and `docs/openapi/alert_service.openapi.yaml` | The internal Mongo read model preserves v2/v3 version and order. The public response/OpenAPI boundary remains v2 until the G05 API contract work; v3 projections fail closed there rather than being relabeled v2. |
| React | Analyst Console validators and Engine Intelligence panels | The UI currently validates the v2 API contract. It renders diagnostics, never raw evidence or a Device Risk fraud score; expanded API/UI support remains a G05 task. |
| External consumers | Not fully inventoried | Compatibility is unknown until every external consumer is identified and verified. No repository test is proof of deployed reader versions. |
| Fixture support | `TransactionFixtures` in `common-test-support` | This module is used in test scope only; the builder is not a runtime producer, listener, or consumer. |

## Source-scan review

The repository scan currently finds 33 Java files that reference `TransactionScoredEvent`. It scans `src/main` Java
sources, excludes test and generated-output paths, and therefore also sees the separately scoped `common-test-support`
module. It is a reference inventory rather than a count of Kafka consumers.

The two additions to the reviewed reference set are
`common-events/src/main/java/com/frauddetection/common/events/kafka/JacksonKafkaSerializer.java` and
`common-events/src/main/java/com/frauddetection/common/events/kafka/JacksonKafkaDeserializer.java`. The serializer
applies the shared bounded-wire check before publishing a typed scored event. The deserializer applies that check
before constructing the event and handing failures to the configured Kafka recovery handler. Neither class declares
a listener, consumer group, topic, retry policy, deduplication rule, projection, or API path; they are shared wire
adapters, not additional consumer registrations. The package-private
`EngineIntelligenceKafkaPayloadBoundary` is called by both adapters and validates raw nested JSON size and duplicate
properties; it is not itself a typed scored-event consumer.

Runtime consumer coordinates remain owned by the alert-service listener configuration: the baseline listener
consumes `transactions.scored`; Engine Intelligence and ML evidence use separate consumer groups on that topic. Their
redrive paths use `transactions.redrive`, `engine-intelligence.redrive`, and `ml.prediction-evidence.redrive`, with
separate dead-letter/quarantine handling and redrive disabled by default. Baseline occurrence admission is
idempotent/stale/conflict-aware; Engine Intelligence binds projection to the exact scoring occurrence and defers an
ordering gap; exact ML evidence has a separate projection and recovery path. None of those paths makes an external
consumer or deployed v2 compatibility attestable from this repository.

There is no direct `TransactionScoredEvent` deserializer in API or analyst console UI; those paths consume bounded
read DTOs and their own contract validators.

## Failure isolation and recovery

All current scored-event consumers use the same strict full-event deserialization and accept valid nested v2/v3
summaries while retaining the outer event v2 and exact ML evidence XOR. The authoritative listener validates the full
summary at ingress before applying its unchanged baseline event. Diagnostic persistence is isolated from
baseline processing: a successfully consumed base event is not replayed solely because a diagnostic store is
unavailable. The Engine Intelligence consumer persists an ordering-gap envelope before acknowledging it; a fenced
worker retries once the authoritative occurrence exists without down-converting its nested version. Conflicts fail
closed and bounded retry/age exhaustion is
observable as `UNRESOLVED`.

The immutable ML evidence consumer and Engine Intelligence projection consumer each have separate consumer groups,
bounded retry, dead-letter handling, and dedicated redrive topics. Redrive records require original topic, group,
partition, offset, and transaction-key provenance. Headers provide consistency checks, not authorization or a second
source of business truth.

The source-scan guard fails with `TRANSACTION_SCORED_EVENT_CONSUMER_INVENTORY_REVIEW_REQUIRED` whenever a new
production-source reference is added without review. The reviewer must classify its role before updating the
inventory; a new typed reference does not by itself prove a new Kafka consumer. The guard is a review trigger, not a
substitute for design review.

For G04, the reviewed alert-service reader and persistence path is
`alert-service/src/main/java/com/frauddetection/alert/messaging/EngineIntelligenceProjectionEventListener.java` ->
`alert-service/src/main/java/com/frauddetection/alert/engineintelligence/EngineIntelligencePendingProjectionService.java` ->
`alert-service/src/main/java/com/frauddetection/alert/engineintelligence/EngineIntelligencePendingProjection.java` ->
`alert-service/src/main/java/com/frauddetection/alert/engineintelligence/EngineIntelligenceMongoConversionsConfiguration.java` ->
`alert-service/src/main/java/com/frauddetection/alert/engineintelligence/EngineIntelligencePendingProjectionWorker.java` ->
`alert-service/src/main/java/com/frauddetection/alert/engineintelligence/EngineIntelligenceProjectionService.java` ->
`alert-service/src/main/java/com/frauddetection/alert/engineintelligence/EngineIntelligenceProjectionMapper.java`.
Projection reads are validated by
`alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceReadModelPolicy.java`
and mapped by
`alert-service/src/main/java/com/frauddetection/alert/engineintelligence/api/EngineIntelligenceReadModelMapper.java`;
projection-only redrive is owned by
`alert-service/src/main/java/com/frauddetection/alert/messaging/EngineIntelligenceRedriveListener.java`.
The Mongo converter keeps the explicit nested contract version and reads previously stored v2 timestamps without
rewriting or deleting historical records.

## Current-version acceptance and cutover

There is no parallel v1 runtime, compatibility parser, automatic conversion, or automatic deletion path. The current
alert-service Kafka readers accept only a valid outer v2 event and, when present, a valid nested v2 or v3 summary.
Mongo projection writes and the internal projection read model preserve that nested version and exact occurrence
provenance. The public API/React v3 path remains for G05. Historical or malformed records are rejected or quarantined
according to the owning recovery/retention procedure; consumers must not invent identity, model lineage, evidence, or a
lower-risk status.

Before enabling producer emission or deploying a reader change, the operator must verify the bounded retained-topic
and projection scope, confirm all known deployed readers understand the selected nested version, and identify external
consumers. A rollback to a v2-only reader is not a compatibility strategy after v3 events exist: it requires proof
that no v3 event can reach that reader. This is a controlled deployment decision, not an application startup
migration.

## Non-claims

Engine Intelligence is diagnostic. Its current producer, Kafka, projection, API, and UI paths do not alter final
fraud decisions, payment authorization, alert severity, rules, model thresholds, feedback ownership, or Device Risk
admission. Device Risk remains a declared optional identity only; its runtime activation is separately blocked until
independently authenticated, occurrence-bound evidence exists.
