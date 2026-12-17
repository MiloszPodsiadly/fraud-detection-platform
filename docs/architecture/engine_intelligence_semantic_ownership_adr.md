# Engine Intelligence Semantic Ownership ADR

Status: current semantic ownership decision. FDP-129 statements are historical where explicitly named.

## Context

Engine Intelligence now spans feature facts, Rules, Python ML, optional Velocity diagnostics, public event mapping,
alert-service projection, bounded API/OpenAPI, and Analyst Console rendering. The same fraud fact can otherwise be
double-counted through a rule flag, recent-count feature, and per-minute-rate feature, while optional-engine failures
can accidentally look like low risk.

## Decision

Feature Enricher owns factual observations only. It provides bounded facts such as `recentTransactionCount`,
`recentTransactionCountWindow`, `recentAmountSumPln`, and `transactionVelocityPerMinute`; it does not decide fraud
semantics, Velocity severity, Rules/ML comparison, analyst recommendations, or final actions.

Rules owns baseline business-rule interpretation and the single Rules contribution for current canonical
representations of a given underlying fact. Current Rules scoring is `rule-based-engine` / `v2`, and the diagnostic
adapter descriptor is `rules.primary` / `2.0.0`. Rules may use the same official rapid-transfer threshold facts as
other components, but it must not double-count redundant representations of the same semantic signal.

Canonical Rules facts are authoritative. Canonical true contributes through the canonical policy. Canonical false is
not missing and cannot be overridden by removed feature-flag, case-candidate, or top-level duplicate representations.
Present-invalid canonical facts fail closed and do not activate a scoring fallback. Unsupported currencies are
rejected instead of being converted with a default rate.

Python ML owns bounded ML score context only. The current public comparison identity is explicitly `RULES_VS_ML` with
`comparedEngineIds=["rules.primary","ml.python.primary"]`; it is not generic all-engine agreement.

VelocitySignalPolicy owns current Velocity v1 semantics. `velocity-v1` is Velocity lineage only, independent from
Rules V1/V2 naming. Velocity requires `recentTransactionCountWindow=PT1M`; count, window, and per-minute rate must be
mutually consistent when all are present. Inconsistent present values degrade Velocity with
`VELOCITY_FEATURES_INCONSISTENT`. Velocity score is deterministic normalized risk severity, not calibrated fraud
probability and not model confidence.

The orchestrator owns optional-engine failure isolation and execution metadata. Optional Velocity failures must not
break Rules/ML diagnostic runtime execution or baseline scoring. Published `latencyMs` comes from monotonic elapsed
measurement; `generatedAt` is a wall-clock timestamp and must not be used as the latency source.

The public event contract owns one exact six-engine identity inventory in canonical order: Rules, ML, Velocity,
Device Risk, Merchant Risk, and Graph Risk. Each identity has an explicit status and bounded reason codes; skipped
engines remain represented in the inventory without fabricated evidence. The comparator remains strictly
Rules-versus-ML. Merchant and Graph remain uncalibrated candidate diagnostics and cannot expose calibrated risk or
score. Current readers reject historical partial engine inventories and unknown identities. Changes to comparison
identity, changed PT1M meaning, or any probability claim still require explicit contract review.

## Rejected Alternatives

- Score the same rapid-transfer anomaly separately through flag, count, and rate semantics.
- Treat agreement as a generic all-engine comparison without comparison identity.
- Include Velocity in `RULES_VS_ML` score-delta semantics.
- Silently disable Velocity under contradictory configuration or contradictory present feature facts.
- Treat Velocity severity as calibrated fraud probability or model confidence.
- Infer low risk, zero score, or safe status from unavailable, timeout, skipped, degraded, or missing engine results.

## Non-goals

This ADR does not change authentication, authorization, tenant isolation, payment authorization, automatic
approve/decline/block behavior, fraud-case workflow, model retraining, rule update workflow, external attestation, or
compatibility guarantees for unknown external consumers.

Historical event compatibility remains an event/read compatibility concern only. It is not part of current Rules V2
production scoring and must not be reintroduced as a scoring fallback.
