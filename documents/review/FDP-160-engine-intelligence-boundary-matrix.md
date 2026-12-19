# Engine intelligence wire boundary matrix

The dedicated read endpoint and the embedded transaction-detail field represent the same projection through different versionless contracts. Their status vocabulary, root envelope, and nullable-field serialization are intentionally distinct.

| Contract detail | Dedicated read endpoint | Embedded transaction detail |
| --- | --- | --- |
| Root when projected | `transactionId`, `available: true`, `generatedAt`, `comparison`, counts, `engines`, `diagnosticSignals`, `warnings` | `status`, `generatedAt`, `comparison`, `engines`, `diagnosticSignals`, `warnings` |
| Root when no projection | `transactionId`, `available: false`, `reason: NOT_PROJECTED`; other nullable fields omitted | `status: ABSENT`, `generatedAt: null`, `comparison: null`, and empty arrays |
| Projection read failure | HTTP 503 error response, not an engine-intelligence read model | `status: UNAVAILABLE`, null `generatedAt` / `comparison`, and empty arrays |
| Engine statuses | `AVAILABLE`, `UNAVAILABLE`, `TIMEOUT`, `DEGRADED`, `FALLBACK_USED`, `SKIPPED` | `AVAILABLE`, `UNAVAILABLE`, `TIMEOUT`, `DEGRADED`, `NOT_APPLICABLE` |
| Diagnostic signal statuses | `AVAILABLE`, `UNAVAILABLE`, `TIMEOUT`, `DEGRADED`, `FALLBACK_USED` (`SKIPPED` has no signal) | `AVAILABLE`, `UNAVAILABLE`, `TIMEOUT`, `DEGRADED` (`NOT_APPLICABLE` has no signal) |
| Not evaluated engine slot | Optional slots serialize as `SKIPPED`, `scoreBucket: UNAVAILABLE`, empty `reasonCodes`; null `riskLevel` and `modelIdentity` are omitted | Optional slots map to `NOT_APPLICABLE`, `scoreBucket: UNAVAILABLE`, empty `reasonCodes`; nullable `riskLevel` is emitted as `null` |
| Unavailable risk field | Omitted under Jackson `NON_NULL`; an available result must carry a risk level | Explicit `null` under the public response shape |
| Fallback | Preserves `FALLBACK_USED` and its operational signal; risk classification is omitted | Maps fallback to public `DEGRADED`; nullable risk is explicit |
| Root status | Not present. The adapter does not derive or require one. | Required and derived from public engine statuses and warnings by the embedded contract. |

Both boundaries retain the same six engine identities and order, comparison semantics, bounded values, reason ownership, model-attribution rules, and signal-to-engine coherence. The public embedded mapper performs explicit status translation; a validator must not treat one boundary's status token or omitted/null convention as an alias for the other.

## Shared regression corpus

The embedded public corpus contains 19 one-invariant mutations over the Java-serialized embedded baseline. The dedicated adapter runs 16 applicable mutations over the Java-serialized dedicated baseline. It excludes the embedded-only root `status` contradiction and the two engine status mutations (`SKIPPED`, `FALLBACK_USED`) that are legal on the dedicated boundary; the adapter separately rejects an unexpected dedicated root `status` field. The pristine baseline is accepted before either boundary's mutation family is applied.
