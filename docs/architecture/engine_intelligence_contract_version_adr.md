# Engine Intelligence Contract Version Decision

Status: the current producer emits nested Engine Intelligence `contractVersion=2`. Shared readers support the immutable
v2 definition and an explicit expanded v3 definition. G04 extends alert-service Kafka consumers, pending/replay paths,
Mongo projection writes, and the internal projection read model to preserve and validate that version. This does not
activate candidate engines, change the producer, or prove that public API/UI and external consumers are ready.

## Version-scoped identity registry

`FraudEngineIdentityContract` is the canonical identity registry. Each supported version exposes its own immutable
definition; the unversioned legacy APIs continue to describe v2, and no caller defaults to the newest definition.

| Nested contract | Canonical order | Required | Optional | Maximum |
| --- | --- | --- | --- | ---: |
| v2 | `rules.primary`, `ml.python.primary`, `velocity.primary`, `device.primary` | Rules, ML | Velocity, Device Risk | 4 |
| v3 | `rules.primary`, `ml.python.primary`, `velocity.primary`, `device.primary`, `merchant.primary`, `graph.primary` | Rules, ML | Velocity, Device Risk, Merchant Risk, Graph Risk | 6 |

Both definitions require unique identities, exact ID/type pairing, strict relative order, Rules and ML, and the same
`RULES_VS_ML` comparator over exactly `[rules.primary, ml.python.primary]`. Optional entries remain absent unless an
authorized producer explicitly supplies them. The v3 registry is contract vocabulary only; it is not evidence that an
engine ran.

## Diagnostic candidate semantics

Merchant Risk and Graph Risk are admitted only under nested v3. Both are uncalibrated diagnostic candidates and may use
only `DEGRADED` or `UNAVAILABLE`, `scoreBucket=UNAVAILABLE`, a null risk level, and no model identity. A present
candidate result must carry at least one owned, reviewed reason code. Candidate diagnostic signals use
`DIAGNOSTIC_SIGNAL`, match the parent engine identity and status, carry no risk level, and retain the unavailable score
bucket. These signals do not describe calibrated risk, fraud, approval, or the absence of fraud.

The v3 Merchant reason allowlist is `MERCHANT_SCORE_NOT_CALIBRATED`, `MERCHANT_SIGNALS_UNAVAILABLE`,
`MERCHANT_FIRST_OBSERVED_IN_WINDOW`, and `MERCHANT_PREVIOUSLY_OBSERVED_IN_WINDOW`. The Graph allowlist is
`GRAPH_SIGNAL_NOT_CALIBRATED`, `GRAPH_SHARED_DEVICE_OCCURRENCES_OBSERVED`, `GRAPH_OWNER_EVIDENCE_PENDING`,
`GRAPH_PROVIDER_NOT_CONFIGURED`, `GRAPH_AUTHORITY_UNAVAILABLE`, `GRAPH_READ_DEADLINE_EXCEEDED`,
`GRAPH_ACCESS_REJECTED`, `GRAPH_AUTHORITY_DENIED`, `GRAPH_OWNER_CONFLICT`, and
`GRAPH_CANDIDATE_SET_INCOMPLETE`. Codes remain owned by their exact engine. Private explanations, evidence values,
identifiers, and raw provider details are not part of this contract. Existing reason ownership, warning semantics,
Device restrictions, signal-parent consistency, and comparator behavior remain in force.

## Bounded wire and unchanged scoring

The nested summary remains capped at 16,384 serialized UTF-8 bytes. Existing limits remain: five diagnostic signals,
ten warnings, five reason codes per engine, and 128 characters for bounded strings. Readers require an explicit
integral supported version and reject missing, null, fractional, wrongly typed, and unsupported version values. Expanded
v3 child objects reject unreviewed fields and type coercion. Existing v2 unknown-field handling remains unchanged.

The outer `TransactionScoredEvent.eventContractVersion=2` and private exact-ML evidence XOR are independent invariants
and remain unchanged. Candidate registration, scoring weights, canonical final score, risk, recommendation, baseline
reasons, event identity, alert/case behavior, model identity, and ML evidence are unchanged. The producer's current
nested default remains v2; v3 output is limited to explicit test fixtures and version-aware construction.

## Code and deployment compatibility

| Producer code and wire | Reader deployment | Result |
| --- | --- | --- |
| Current producer, nested v2 | v2 reader or expanded v2/v3 reader | Supported; producer output remains unchanged. |
| Explicit v3 fixture | Expanded alert-service Kafka and Mongo projection readers | Supported and exercised with synthetic fixtures; this is not candidate execution or external deployment readiness evidence. |
| Explicit v3 payload | v2-only reader | Incompatible; the v2 reader rejects the unsupported version. |
| Historical v1, missing, null, malformed, or unknown version | v2/v3 common reader | Rejected; no automatic reinterpretation or conversion. |
| Retained v2 records in Kafka, DLT, Mongo projections, or exports | Expanded reader | Remain v2 and retain v2 identity/reason semantics. No migration or deletion is implied. |
| Current producer or reader | External consumer | Compatibility is unknown until that consumer is identified and verified. |

The current alert-service Kafka and Mongo projection paths accept v3 while the shipping producer remains v2. Public
REST/OpenAPI, Analyst Console, feedback/export semantics, and deployed external consumers still need coordinated
version-aware review before v3 may be produced or exposed. Current readers reject nested version 1. This decision makes
no global backwards-compatibility claim. Rollback and retained-data operations require a separately governed plan;
deleting data is not a compatibility mechanism.

## Shared test contract corpus

The authoritative synthetic examples and negative wire cases live under
`common-events/src/test/resources/fixtures/engine-intelligence`. The
`engine_intelligence_contract_corpus.json` manifest lists the expanded summary examples, expected identity order, and
the strict-wire case corpus. The examples describe accepted wire shapes only; they do not claim that Merchant Risk or
Graph Risk executed.

`common-events` Java tests load these files from its test resources. Downstream Java tests may read the same repository
path relative to their module working directory; the files are deliberately not in `src/main/resources` and are not
packaged as runtime fixtures. Analyst Console contract tests use their shared-fixture loader, which resolves the same
`../common-events/src/test/resources/fixtures/engine-intelligence` directory. Keep raw duplicate-key examples as text
so consumers test the original bytes instead of a parsed and reserialized object. Later reader work should extend these
shared cases rather than copy a second authoritative set.
