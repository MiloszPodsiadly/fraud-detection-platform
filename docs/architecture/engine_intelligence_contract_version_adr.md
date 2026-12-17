# Engine Intelligence Single-Contract Decision

Status: accepted pre-release amendment for FDP-160. The originally approved R2 A5 requirement called for an explicitly
versioned and bounded Engine Intelligence contract. This amendment keeps the strict bounds and validation while choosing
one canonical, versionless nested schema before public release. It does not erase or reinterpret the original R2 A5
requirement. Any future externally deployed schema evolution requires a separately reviewed decision.

## Decision

Engine Intelligence uses one nested schema across producer mapping, Kafka serialization and consumption, Mongo
projection and recovery, REST/OpenAPI, feedback export, shared fixtures, and the Analyst Console. The nested summary has
no `contractVersion` field, no version-based dispatch, no legacy fallback, and no accepted partial inventory.

The independent outer `TransactionScoredEvent.eventContractVersion=2` remains required. Model identity, exact ML
prediction evidence, source evidence, signatures, recovery provenance, feedback-dataset schema, and other bounded
contracts retain their own versioning where defined. Removing the nested Engine Intelligence selector does not alter
those contracts.

## Canonical identity registry

`FraudEngineIdentityContract` owns the exact identity, type, and order policy:

| Position | Engine ID | Type | Comparison role |
| ---: | --- | --- | --- |
| 1 | `rules.primary` | Rules | Required `RULES_VS_ML` participant |
| 2 | `ml.python.primary` | ML model | Required `RULES_VS_ML` participant |
| 3 | `velocity.primary` | Velocity | Diagnostic slot |
| 4 | `device.primary` | Device Risk | Diagnostic slot |
| 5 | `merchant.primary` | Merchant Risk | Diagnostic slot |
| 6 | `graph.primary` | Graph Risk | Diagnostic slot |

A present summary contains exactly these six unique entries in this order and with the declared types. Presence of a slot
is not evidence that its engine executed: status and bounded reason codes must report what actually happened. Candidate
engines remain non-authoritative; this contract does not register them, enable them, or allow them to affect scores,
recommendations, alerts, cases, or decisions. Comparison remains exactly `RULES_VS_ML` over the first two identities.

## Bounds and semantics

The serialized nested summary is limited to 16,384 UTF-8 bytes. Existing limits remain five diagnostic signals, ten
warnings, five reason-code occurrences per engine, and 128 characters per bounded string. Readers enforce exact identity,
type, uniqueness, order, reason ownership, status semantics, strict JSON parsing, and the byte limit. Old nested payloads
with `contractVersion`, incomplete lists, or a previous two/four-entry shape fail closed; there is no reinterpretation,
automatic conversion, or alternate accepted schema.

The outer event version and exact-ML evidence XOR remain unchanged. Candidate registration, canonical final score, risk,
recommendation, baseline reasons, event identity, alert/case behavior, model identity, and ML evidence are unchanged.
`SKIPPED` and `NOT_APPLICABLE` remain truthful non-execution states rather than fabricated engine results.

## Pre-release cutover and retained data

This is a pre-release contract consolidation, not a claim of global backward compatibility. Before deploying a producer or
reader using the single contract, owners must identify the bounded retained Kafka, dead-letter, pending-work, and Mongo
projection scope. Historical nested-version payloads are rejected by current readers. They must be handled under the
owning retention and recovery procedures: archive or quarantine the approved bounded scope, or use a separately reviewed
offline migration that proves occurrence identity and preserves timestamps and BSON date semantics. No runtime fallback,
automatic backfill, implicit rewrite, or data deletion is authorized by this decision. Any destructive reset requires an
independent owner-approved operational action and verified backup/retention disposition.

Unknown external consumers remain a deployment blocker until identified and verified. Repository tests do not attest
deployed consumer compatibility. A rollback must use a reader and retained-data state proven compatible with the
versionless canonical payload; it must not silently restore a nested-version parser.

## Shared test contract corpus

The authoritative examples and negative wire cases live under
`common-events/src/test/resources/fixtures/engine-intelligence`. The
`engine_intelligence_contract_corpus.json` manifest lists canonical six-slot examples and strict-wire rejection cases.
Fixtures that contain a nested version or partial legacy inventory exist only to prove rejection; they are not accepted
wire shapes and are never runtime migration input.

Java tests load these files from common-events test resources. Downstream Java tests may read the same repository path
relative to their module working directory; these files are not packaged as runtime resources. Analyst Console contract
tests use the same shared-fixture directory. Keep duplicate-key cases as raw text so the consumers validate original
bytes rather than parsed and reserialized JSON.
