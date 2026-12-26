package com.frauddetection.common.events.source;

import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.kafka.JacksonKafkaDeserializer;
import com.mongodb.MongoException;
import com.mongodb.ReadConcern;
import com.mongodb.ReadPreference;
import com.mongodb.TransactionOptions;
import com.mongodb.WriteConcern;
import com.mongodb.client.ClientSession;
import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoCollection;
import com.mongodb.client.MongoDatabase;
import org.bson.Document;
import tools.jackson.databind.json.JsonMapper;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.function.BiFunction;
import java.util.function.Function;

import static com.frauddetection.common.events.source.SourceOccurrenceSchema.*;
import static com.mongodb.client.model.Filters.*;
import static com.mongodb.client.model.Updates.*;

/** One immutable scored snapshot per authenticated source + explicit run. Kafka delivery is at least once:
 * every retry uses the same scored ID/time/content, hence the existing alert occurrence fence can deduplicate it.
 * PUBLISHED means a broker ack was durably recorded, not that an alert consumer has processed the record.
 */
public final class MongoSourceOccurrenceStore implements SourceBaselineEvaluationAccess {
    public static final String INITIAL_RUN = SourceOccurrenceRunId.INITIAL_RUN;
    private static final JsonMapper JSON = JsonMapper.builder().findAndAddModules().build();
    static final Duration MAX_POST_PUBLICATION_WINDOW = Duration.ofMinutes(15);
    private static final TransactionOptions TX = TransactionOptions.builder().readConcern(ReadConcern.SNAPSHOT)
            .writeConcern(WriteConcern.MAJORITY).readPreference(ReadPreference.primary()).build();
    public enum Status { ABSENT, PENDING, PUBLISHING, PUBLISHED, RETRY_EXHAUSTED, EXPIRED, UNAVAILABLE, CONFLICT, UNVERIFIED }
    public enum RedriveReason { BROKER_RECOVERED, OPERATOR_RECONCILIATION }
    public enum LaterAssessmentWriteStatus { STORED, REPLAY, CONFLICT, DENIED, EXPIRED, UNAVAILABLE }
    public record LaterAssessmentWriteResult(LaterAssessmentWriteStatus status, String commitment) {
        public LaterAssessmentWriteResult {
            Objects.requireNonNull(status);
            if ((status == LaterAssessmentWriteStatus.STORED || status == LaterAssessmentWriteStatus.REPLAY)
                    != (commitment != null) || commitment != null && !commitment.matches("[0-9a-f]{64}")) {
                throw new IllegalArgumentException("SOURCE_LATER_RISK_WRITE_RESULT_INVALID");
            }
        }
        @Override public String toString() { return "LaterAssessmentWriteResult[" + status + ",redacted]"; }
    }
    public record Result(Status status, String id, TransactionScoredEvent event, String claimId) {
        public Result(Status status, String id, TransactionScoredEvent event) { this(status, id, event, null); }
        @Override public String toString() { return "SourceOccurrenceResult[" + status + "]"; }
    }
    public record RecoveryHealth(long pending, long publishing, long exhausted, long oldestPendingAgeSeconds) { }
    public record PostPublicationHandoffClaim(String occurrenceId, String leaseId, SourceLineage authorization,
                                              SourceOccurrenceAccess.Reference reference, TransactionScoredEvent event,
                                              Instant deadline) {
        public PostPublicationHandoffClaim {
            Objects.requireNonNull(occurrenceId);
            Objects.requireNonNull(leaseId);
            Objects.requireNonNull(authorization);
            Objects.requireNonNull(reference);
            Objects.requireNonNull(event);
            Objects.requireNonNull(deadline);
            if (authorization.state() != SourceLineage.State.VERIFIED || event.engineIntelligence() == null) {
                throw new IllegalArgumentException("SOURCE_POSTPUBLICATION_CLAIM_INVALID");
            }
        }
        @Override public String toString() { return "PostPublicationHandoffClaim[redacted]"; }
    }
    public record LaterAssessmentClaim(String occurrenceId, String leaseId, SourceLineage authorization,
                                       TransactionEnrichedEvent input, SourceOccurrenceAccess.Reference reference,
                                       TransactionScoredEvent event, byte[] baselinePayload,
                                       PostPublicationOwnerHandoffResponse ownerEvidence, Instant deadline) {
        public LaterAssessmentClaim {
            Objects.requireNonNull(occurrenceId);
            Objects.requireNonNull(leaseId);
            Objects.requireNonNull(authorization);
            Objects.requireNonNull(input);
            Objects.requireNonNull(reference);
            Objects.requireNonNull(event);
            Objects.requireNonNull(baselinePayload);
            Objects.requireNonNull(ownerEvidence);
            Objects.requireNonNull(deadline);
            if (authorization.state() != SourceLineage.State.VERIFIED || baselinePayload.length == 0
                    || ownerEvidence.status() != PostPublicationOwnerHandoffResponse.Status.VERIFIED
                    || ownerEvidence.envelope().kind() != PostPublicationOwnerHandoffResponse.ResultKind.ENGINE_RESULT) {
                throw new IllegalArgumentException("SOURCE_LATER_ASSESSMENT_CLAIM_INVALID");
            }
            baselinePayload = java.util.Arrays.copyOf(baselinePayload, baselinePayload.length);
        }
        @Override public byte[] baselinePayload() { return java.util.Arrays.copyOf(baselinePayload, baselinePayload.length); }
        @Override public String toString() { return "LaterAssessmentClaim[redacted]"; }
    }
    public record Lookup(SourceLineage.State state, SourceScoredOccurrence binding) {
        @Override public String toString() { return "SourceOccurrenceLookup[" + state + "]"; }
    }
    private final MongoClient client;
    private final MongoDatabase db;
    private final MongoSourceLineage lineage;
    private final Clock clock;
    private final SourceOccurrenceCipher cipher;
    private final Duration retention;

    public MongoSourceOccurrenceStore(MongoClient client, String database, String expectedUser, SourceSignatureVerifier policy,
                                      Clock clock, SourceOccurrenceCipher cipher, Duration payloadRetention) {
        this(client, database, expectedUser, policy, clock, cipher, payloadRetention, true);
    }

    private MongoSourceOccurrenceStore(MongoClient client, String database, String expectedUser, SourceSignatureVerifier policy,
                                       Clock clock, SourceOccurrenceCipher cipher, Duration payloadRetention, boolean writer) {
        this.client = Objects.requireNonNull(client); this.clock = Objects.requireNonNull(clock); this.cipher = Objects.requireNonNull(cipher);
        if (payloadRetention == null || payloadRetention.isNegative() || payloadRetention.isZero()
                || payloadRetention.compareTo(Duration.ofDays(1)) > 0 || payloadRetention.getNano() % 1_000_000 != 0) {
            throw new IllegalArgumentException("SOURCE_OCCURRENCE_RETENTION_INVALID");
        }
        retention = payloadRetention;
        lineage = new MongoSourceLineage(client, database, expectedUser, MongoSourceLineage.Stage.SCORER, policy, clock);
        if (writer) { lineage.requireOccurrenceWriter(); }
        db = client.getDatabase(database).withReadConcern(ReadConcern.MAJORITY).withWriteConcern(WriteConcern.MAJORITY)
                .withReadPreference(ReadPreference.primary());
        if (!writer) { requireOccurrenceReaderPrincipal(expectedUser); }
        SourceOccurrenceSchema.initialize(db, false);
    }

    private void requireOccurrenceReaderPrincipal(String expectedUser) {
        Document auth = db.runCommand(new Document("connectionStatus", 1).append("showPrivileges", true)).get("authInfo", Document.class);
        List<Document> users = auth == null ? null : auth.getList("authenticatedUsers", Document.class);
        List<Document> privileges = auth == null ? null : auth.getList("authenticatedUserPrivileges", Document.class);
        if (users == null || users.size() != 1 || !expectedUser.equals(users.getFirst().getString("user")) || privileges == null) {
            throw new IllegalArgumentException("SOURCE_OCCURRENCE_READ_ONLY_PRINCIPAL_REQUIRED");
        }

        java.util.Map<String, Set<String>> allowed = new java.util.HashMap<>();
        allowed.put("", Set.of("listCollections"));
        for (String collection : List.of("source_admission_identities", "source_admission_receipts", "source_lineage_raw",
                "source_lineage_enriched", OCCURRENCES)) {
            allowed.put(collection, Set.of("find"));
        }
        for (String collection : List.of("source_lineage_raw", "source_lineage_enriched", "source_lineage_raw_counts",
                "source_lineage_enriched_counts", OCCURRENCES, COUNTS)) {
            allowed.merge(collection, Set.of("listIndexes"), (existing, additional) -> {
                Set<String> combined = new java.util.HashSet<>(existing);
                combined.addAll(additional);
                return Set.copyOf(combined);
            });
        }

        java.util.Map<String, Set<String>> observed = new java.util.HashMap<>();
        for (Document privilege : privileges) {
            Document resource = privilege.get("resource", Document.class);
            List<String> actions = privilege.getList("actions", String.class);
            String collection = resource == null ? null : resource.getString("collection");
            if (resource == null || !db.getName().equals(resource.getString("db")) || collection == null || actions == null
                    || !allowed.containsKey(collection) || !allowed.get(collection).containsAll(actions) || actions.isEmpty()) {
                throw new IllegalArgumentException("SOURCE_OCCURRENCE_READ_ONLY_PRINCIPAL_REQUIRED");
            }
            observed.computeIfAbsent(collection, ignored -> new java.util.HashSet<>()).addAll(actions);
        }
        if (!observed.equals(allowed)) {
            throw new IllegalArgumentException("SOURCE_OCCURRENCE_READ_ONLY_PRINCIPAL_REQUIRED");
        }
    }

    /** Private read capability; rejects writer/owner credentials and exposes no publication methods. */
    public static SourceOccurrenceAccess readOnly(MongoClient client, String database, String expectedUser, SourceSignatureVerifier policy,
                                                  Clock clock, SourceOccurrenceCipher cipher, SourceSignatureVerifier.Context expectedContext) {
        return new MongoSourceOccurrenceStore(client, database, expectedUser, policy, clock, cipher, Duration.ofDays(1), false).readOnly(expectedContext);
    }

    /** Read-only, current-lineage-authorized consumer seam for FDP-163. */
    public static SourceLaterRiskAssessmentAccess laterRiskAssessmentReadOnly(
            MongoClient client, String database, String expectedUser, SourceSignatureVerifier policy,
            Clock clock, SourceOccurrenceCipher cipher, SourceSignatureVerifier.Context expectedContext) {
        return new MongoSourceOccurrenceStore(client, database, expectedUser, policy, clock, cipher,
                Duration.ofDays(1), false).laterRiskAssessmentReadOnly(expectedContext);
    }

    public Result resume(TransactionEnrichedEvent input, String runId) {
        return transaction(session -> {
            SourceLineage authorization = lineage.enriched(session, input);
            if (authorization.state() != SourceLineage.State.VERIFIED) { return authorizationFailure(authorization); }
            String id = runKey(authorization.receiptId(), runId);
            Document row = db.getCollection(OCCURRENCES).find(session, eq("_id", id)).first();
            if (row == null) { return result(Status.ABSENT); }
            return restore(session, row, authorization.receiptId(), authorization.eventCommitment());
        });
    }

    public Result prepare(TransactionEnrichedEvent input, String runId, TransactionScoredEvent candidate) {
        return prepare(input, runId, candidate, null);
    }

    /** Stores exact private baseline facts atomically with the immutable initial scored occurrence. */
    public Result prepare(TransactionEnrichedEvent input, String runId, TransactionScoredEvent candidate, byte[] baselinePayload) {
        return transaction(session -> {
            SourceLineage source = lineage.enriched(session, input);
            if (source.state() != SourceLineage.State.VERIFIED) { return authorizationFailure(source); }
            if (!sameInput(input, candidate)) { return result(Status.CONFLICT); }
            String id = runKey(source.receiptId(), runId);
            Document existing = db.getCollection(OCCURRENCES).find(session, eq("_id", id)).first();
            if (existing != null) { return restore(session, existing, source.receiptId(), source.eventCommitment()); }
            if (candidate.eventId() == null || !candidate.eventId().matches("[A-Za-z0-9._:-]{1,128}") || candidate.createdAt() == null) {
                return result(Status.CONFLICT);
            }
            Instant now = clock.instant().truncatedTo(ChronoUnit.MILLIS);
            Instant expiry = now.plus(retention);
            Instant sourceExpiry = lineage.receiptExpiry(source.receiptId());
            if (sourceExpiry.isBefore(expiry)) { expiry = sourceExpiry; }
            if (!expiry.isAfter(now)) { return result(Status.UNAVAILABLE); }
            Document row = new Document("_id", id).append("schemaVersion", 2).append("receiptId", source.receiptId())
                    .append("enrichedCommitment", source.eventCommitment()).append("runId", runId).append("eventId", candidate.eventId())
                    .append("eventCreatedAt", candidate.createdAt().toString()).append("fingerprint", SourceScoredOccurrence.fingerprint(candidate))
                    .append("createdAt", Date.from(now)).append("expiresAt", Date.from(expiry)).append("state", "PENDING").append("attempts", 0)
                    .append("recoveryEpoch", 0).append("nextAttemptAt", Date.from(now))
                    .append("postPublicationState", INITIAL_RUN.equals(runId) && candidate.engineIntelligence() != null
                            ? "WAITING_PUBLICATION" : "NOT_APPLICABLE")
                    .append("postPublicationAttempts", 0)
                    .append("postPublicationNextAttemptAt", Date.from(now));
            boolean laterAssessmentEligible = INITIAL_RUN.equals(runId) && candidate.engineIntelligence() != null
                    && baselinePayload != null;
            if (laterAssessmentEligible) {
                row.append("laterAssessmentState", "PENDING").append("laterAssessmentAttempts", 0)
                        .append("laterAssessmentNextAttemptAt", Date.from(now));
            }
            // The encrypted transport snapshot must survive the actual serializer/deserializer without changing occurrence identity.
            byte[] bytes = SourceScoredOccurrence.bytes(JSON, candidate);
            var decoded = new JacksonKafkaDeserializer<>(TransactionScoredEvent.class).deserialize("private-scored-outbox", bytes);
            if (!row.getString("fingerprint").equals(SourceScoredOccurrence.fingerprint(decoded))) { return result(Status.CONFLICT); }
            cipher.encrypt(row, bytes);
            if (baselinePayload != null) {
                cipher.encryptBaseline(row, baselinePayload);
                if (laterAssessmentEligible) {
                    byte[] inputBytes = SourceScoredOccurrence.bytes(JSON, input);
                    TransactionEnrichedEvent decodedInput = new JacksonKafkaDeserializer<>(TransactionEnrichedEvent.class)
                            .deserialize("private-scored-enriched-input", inputBytes);
                    if (!source.eventCommitment().equals(SourceEventCommitment.enriched(decodedInput))
                            || !sameInput(decodedInput, decoded)) { return result(Status.CONFLICT); }
                    cipher.encryptEnrichedInput(row, inputBytes);
                }
            }
            Document collision = db.getCollection(OCCURRENCES).find(session,
                    and(eq("eventId", candidate.eventId()), eq("eventCreatedAt", candidate.createdAt().toString()))).first();
            if (collision != null) {
                db.getCollection(OCCURRENCES).updateOne(session, eq("_id", collision.getString("_id")), set("state", "CONFLICT"));
                return result(Status.CONFLICT);
            }
            var counters = db.getCollection(COUNTS);
            Document counter = counters.find(session, eq("_id", source.receiptId())).first();
            int existingRuns = db.getCollection(OCCURRENCES).find(session, eq("receiptId", source.receiptId()))
                    .projection(new Document("_id", 1)).hintString(SOURCE_RUN_INDEX).limit(MAX_RUNS + 1).into(new ArrayList<>()).size();
            if (existingRuns > MAX_RUNS || (counter == null ? existingRuns != 0
                    : counter.getInteger("schemaVersion", 0) != 1 || counter.getInteger("count", 0) != existingRuns)) { return result(Status.UNAVAILABLE); }
            if (counter == null) { counters.insertOne(session, new Document("_id", source.receiptId()).append("schemaVersion", 1).append("count", 1)); }
            else if (counter.getInteger("count") >= MAX_RUNS) { return result(Status.UNAVAILABLE); }
            else if (counters.updateOne(session, and(eq("_id", source.receiptId()), lt("count", MAX_RUNS)), inc("count", 1)).getModifiedCount() != 1) {
                throw invalid();
            }
            db.getCollection(OCCURRENCES).insertOne(session, row);
            return new Result(Status.PENDING, id, decoded);
        });
    }

    /** Each automatic attempt is durable and globally bounded; no body replay follows an unknown commit. */
    public Result claim(String id) {
        Result claimResult = transaction(session -> {
            Document row = db.getCollection(OCCURRENCES).find(session, eq("_id", id)).first();
            if (row == null) { return result(Status.UNAVAILABLE); }
            Result restored = restore(session, row, row.getString("receiptId"), row.getString("enrichedCommitment"));
            if (restored.status != Status.PENDING && restored.status != Status.PUBLISHING) { return restored; }
            Instant now = clock.instant();
            if ("PUBLISHING".equals(row.getString("state")) && row.get("leaseUntil", Date.class).toInstant().isAfter(now)) {
                return result(Status.UNAVAILABLE);
            }
            Date nextAttempt = row.get("nextAttemptAt", Date.class);
            if ("PENDING".equals(row.getString("state")) && nextAttempt != null && nextAttempt.toInstant().isAfter(now)) {
                return result(Status.UNAVAILABLE);
            }
            if (row.getInteger("attempts") >= 8) {
                Date nowDate = Date.from(now);
                var terminalized = db.getCollection(OCCURRENCES).updateOne(session,
                        and(eq("_id", id), gte("attempts", 8), or(
                                and(eq("state", "PENDING"),
                                        or(exists("leaseUntil", false), lte("leaseUntil", nowDate)),
                                        or(exists("nextAttemptAt", false), lte("nextAttemptAt", nowDate))),
                                and(eq("state", "PUBLISHING"), lte("leaseUntil", nowDate)))),
                        combine(set("state", "RETRY_EXHAUSTED"), set("lastAttemptCode", "BROKER_PUBLISH_FAILED"),
                                unset("leaseId"), unset("leaseUntil"), unset("nextAttemptAt")));
                if (!terminalized.wasAcknowledged() || terminalized.getMatchedCount() != 1 || terminalized.getModifiedCount() != 1) {
                    return result(Status.UNAVAILABLE);
                }
                return result(Status.RETRY_EXHAUSTED);
            }
            String claimId = java.util.UUID.randomUUID().toString();
            var claimed = db.getCollection(OCCURRENCES).updateOne(session,
                    and(eq("_id", id), eq("state", row.getString("state")), lt("attempts", 8)),
                    combine(inc("attempts", 1), set("state", "PUBLISHING"), set("leaseId", claimId),
                            set("leaseUntil", Date.from(now.plusSeconds(120)))));
            if (claimed.getModifiedCount() != 1) { throw invalid(); }
            return new Result(Status.PUBLISHING, id, restored.event, claimId);
        });
        if (claimResult.status() != Status.UNAVAILABLE) { return claimResult; }
        return readBackTerminalClaim(id);
    }

    /** Reconciles a failed CAS or unknown transaction commit before reporting an authoritative terminal state. */
    private Result readBackTerminalClaim(String id) {
        if (id == null) { return result(Status.UNAVAILABLE); }
        return transaction(session -> {
            Document row = db.getCollection(OCCURRENCES).find(session, eq("_id", id)).first();
            if (row == null) { return result(Status.UNAVAILABLE); }
            Result restored = restore(session, row, row.getString("receiptId"), row.getString("enrichedCommitment"));
            return restored.status() == Status.PUBLISHED || restored.status() == Status.RETRY_EXHAUSTED
                    ? restored : result(Status.UNAVAILABLE);
        });
    }

    /** Called only after the real publisher has returned its broker acknowledgement. */
    public Result confirm(String id, TransactionScoredEvent acknowledged, String claimId) {
        return transaction(session -> {
            Document row = db.getCollection(OCCURRENCES).find(session, eq("_id", id)).first();
            if (row == null) { return result(Status.UNAVAILABLE); }
            Instant now = clock.instant().truncatedTo(ChronoUnit.MILLIS);
            Date expiry = row.getDate("expiresAt");
            if (expiry == null || !expiry.toInstant().isAfter(now)) {
                db.getCollection(OCCURRENCES).updateOne(session,
                        and(eq("_id", id), eq("state", "PUBLISHING"), eq("leaseId", claimId)),
                        combine(set("state", "EXPIRED"), set("postPublicationState", "EXPIRED"),
                                unset("leaseId"), unset("leaseUntil")));
                return result(Status.EXPIRED);
            }
            Result restored = restore(session, row, row.getString("receiptId"), row.getString("enrichedCommitment"));
            if (restored.event == null || !SourceScoredOccurrence.fingerprint(acknowledged).equals(row.getString("fingerprint"))) {
                return result(Status.CONFLICT);
            }
            if (restored.status == Status.PUBLISHED) { return restored; }
            if (restored.status != Status.PUBLISHING || row.getInteger("attempts") < 1 || claimId == null
                    || !claimId.equals(row.getString("leaseId"))) { return result(Status.UNAVAILABLE); }
            var updates = combine(set("state", "PUBLISHED"), unset("leaseId"), unset("leaseUntil"), unset("lastAttemptCode"));
            if ("WAITING_PUBLICATION".equals(row.getString("postPublicationState"))) {
                Instant deadline = postPublicationDeadline(now, expiry.toInstant());
                if (!deadline.isAfter(now)) {
                    updates = combine(updates, set("postPublicationState", "EXPIRED"));
                } else {
                    updates = combine(updates, set("postPublicationState", "PENDING"), set("postPublicationDeadline", Date.from(deadline)));
                }
            }
            if (db.getCollection(OCCURRENCES).updateOne(session, and(eq("_id", id), eq("state", "PUBLISHING"), eq("leaseId", claimId)),
                    updates).getModifiedCount() != 1) { throw invalid(); }
            return new Result(Status.PUBLISHED, id, restored.event);
        });
    }

    /** The handoff clock starts at durable broker acknowledgement and is capped by source/row expiry. */
    static Instant postPublicationDeadline(Instant publishedAt, Instant occurrenceExpiresAt) {
        if (publishedAt == null || occurrenceExpiresAt == null) { throw invalid(); }
        Instant ownerDeadline = publishedAt.plus(MAX_POST_PUBLICATION_WINDOW);
        return occurrenceExpiresAt.isBefore(ownerDeadline) ? occurrenceExpiresAt : ownerDeadline;
    }

    /** Returns bounded IDs for work that was made eligible only by durable PUBLISHED confirmation. */
    public List<String> pendingPostPublicationHandoffs(int limit) {
        bounded(limit);
        Date now = Date.from(clock.instant());
        return db.getCollection(OCCURRENCES).find(and(eq("state", "PUBLISHED"), eq("runId", INITIAL_RUN),
                        gt("expiresAt", now), gt("postPublicationDeadline", now), lt("postPublicationAttempts", 8),
                        or(and(eq("postPublicationState", "PENDING"),
                                        or(lte("postPublicationNextAttemptAt", now), exists("postPublicationNextAttemptAt", false))),
                                eq("postPublicationState", "AUTHORIZED"),
                                and(eq("postPublicationState", "LEASED"), lte("postPublicationLeaseUntil", now)))))
                .sort(new Document("postPublicationNextAttemptAt", 1)).limit(limit)
                .map(row -> row.getString("_id")).into(new ArrayList<>());
    }

    public int expireLaterRiskAssessments(int limit) {
        bounded(limit);
        Date now = Date.from(clock.instant());
        var rows = db.getCollection(OCCURRENCES).find(and(eq("state", "PUBLISHED"), eq("runId", INITIAL_RUN),
                        in("laterAssessmentState", List.of("PENDING", "RETRYABLE", "LEASED")),
                        or(lte("expiresAt", now), lte("postPublicationValidUntil", now), gte("laterAssessmentAttempts", 8))))
                .limit(limit).into(new ArrayList<>());
        int changed = 0;
        for (Document row : rows) {
            Date expiry = row.getDate("expiresAt");
            Date validUntil = row.getDate("postPublicationValidUntil");
            Date handoffDeadline = row.getDate("postPublicationDeadline");
            String terminal = expiry == null || !expiry.after(now) || validUntil == null || !validUntil.after(now)
                    ? "EXPIRED" : "EXHAUSTED";
            changed += (int) db.getCollection(OCCURRENCES).updateOne(
                    and(eq("_id", row.getString("_id")), eq("state", "PUBLISHED"),
                            in("laterAssessmentState", List.of("PENDING", "RETRYABLE", "LEASED")),
                            or(lte("expiresAt", now), lte("postPublicationValidUntil", now), gte("laterAssessmentAttempts", 8))),
                    combine(set("laterAssessmentState", terminal), unset("laterAssessmentLeaseId"),
                            unset("laterAssessmentLeaseUntil"), unset("laterAssessmentNextAttemptAt"))).getModifiedCount();
        }
        return changed;
    }

    /** Terminalizes handoffs whose durable publication-relative lease window has elapsed. */
    public int expirePostPublicationHandoffs(int limit) {
        bounded(limit);
        Date now = Date.from(clock.instant());
        var rows = db.getCollection(OCCURRENCES).find(and(eq("state", "PUBLISHED"),
                        in("postPublicationState", List.of("PENDING", "LEASED", "AUTHORIZED")),
                        or(lte("postPublicationDeadline", now), lte("expiresAt", now))))
                .limit(limit).into(new ArrayList<>());
        int changed = 0;
        for (Document row : rows) {
            changed += (int) db.getCollection(OCCURRENCES).updateOne(
                    and(eq("_id", row.getString("_id")), eq("state", "PUBLISHED"),
                            in("postPublicationState", List.of("PENDING", "LEASED", "AUTHORIZED")),
                            or(lte("postPublicationDeadline", now), lte("expiresAt", now))),
                    combine(set("postPublicationState", "EXPIRED"), unset("postPublicationLeaseId"),
                            unset("postPublicationLeaseUntil"))).getModifiedCount();
        }
        var exhausted = db.getCollection(OCCURRENCES).find(and(eq("state", "PUBLISHED"),
                        in("postPublicationState", List.of("PENDING", "LEASED", "AUTHORIZED")), gt("postPublicationDeadline", now),
                        gt("expiresAt", now), gte("postPublicationAttempts", 8)))
                .limit(Math.max(0, limit - changed)).into(new ArrayList<>());
        for (Document row : exhausted) {
            changed += (int) db.getCollection(OCCURRENCES).updateOne(
                    and(eq("_id", row.getString("_id")), eq("state", "PUBLISHED"),
                            in("postPublicationState", List.of("PENDING", "LEASED", "AUTHORIZED")),
                            gt("postPublicationDeadline", now), gt("expiresAt", now), gte("postPublicationAttempts", 8)),
                    combine(set("postPublicationState", "EXHAUSTED"), unset("postPublicationLeaseId"),
                            unset("postPublicationLeaseUntil"))).getModifiedCount();
        }
        return changed;
    }

    /** Returns only bounded initial occurrences with durable owner evidence and retryable assessment state. */
    public List<String> pendingLaterRiskAssessments(int limit) {
        bounded(limit);
        Date now = Date.from(clock.instant());
        return db.getCollection(OCCURRENCES).find(and(eq("state", "PUBLISHED"), eq("runId", INITIAL_RUN),
                        eq("postPublicationState", "COMPLETE"), gt("expiresAt", now), gt("postPublicationValidUntil", now),
                        gt("postPublicationDeadline", now),
                        or(and(in("laterAssessmentState", List.of("PENDING", "RETRYABLE")),
                                        or(lte("laterAssessmentNextAttemptAt", now), exists("laterAssessmentNextAttemptAt", false))),
                                and(eq("laterAssessmentState", "LEASED"), lte("laterAssessmentLeaseUntil", now))),
                        lt("laterAssessmentAttempts", 8)))
                .sort(new Document("laterAssessmentNextAttemptAt", 1)).limit(limit)
                .map(row -> row.getString("_id")).into(new ArrayList<>());
    }

    /** Claims and reloads exact encrypted input, baseline, publication result and current lineage in one transaction. */
    public LaterAssessmentClaim claimLaterRiskAssessment(String id) {
        if (id == null) { return null; }
        return transactionValue(session -> {
            Document row = db.getCollection(OCCURRENCES).find(session, eq("_id", id)).first();
            if (row == null || !"PUBLISHED".equals(row.getString("state")) || !INITIAL_RUN.equals(row.getString("runId"))
                    || !"COMPLETE".equals(row.getString("postPublicationState"))) { return null; }
            Instant now = clock.instant();
            Date nowDate = Date.from(now);
            Date expiry = row.getDate("expiresAt");
            Date handoffDeadline = row.getDate("postPublicationDeadline");
            Date validUntil = row.getDate("postPublicationValidUntil");
            Date nextAttempt = row.getDate("laterAssessmentNextAttemptAt");
            Date priorLeaseUntil = row.getDate("laterAssessmentLeaseUntil");
            String state = row.getString("laterAssessmentState");
            int attempts = row.getInteger("laterAssessmentAttempts", 0);
            if (expiry == null || !expiry.toInstant().isAfter(now) || handoffDeadline == null
                    || !handoffDeadline.toInstant().isAfter(now) || validUntil == null
                    || !validUntil.toInstant().isAfter(now) || attempts >= 8
                    || ("PENDING".equals(state) || "RETRYABLE".equals(state))
                        && nextAttempt != null && nextAttempt.toInstant().isAfter(now)
                    || "LEASED".equals(state) && (priorLeaseUntil == null || priorLeaseUntil.toInstant().isAfter(now))
                    || !Set.of("PENDING", "RETRYABLE", "LEASED").contains(state)) {
                return null;
            }
            Result restored = restore(session, row, row.getString("receiptId"), row.getString("enrichedCommitment"));
            if (restored.status() != Status.PUBLISHED || restored.event() == null) { return null; }
            final TransactionEnrichedEvent input;
            final PostPublicationOwnerHandoffResponse ownerEvidence;
            final byte[] baselinePayload;
            try {
                input = new JacksonKafkaDeserializer<>(TransactionEnrichedEvent.class)
                        .deserialize("private-scored-enriched-input", cipher.decryptEnrichedInput(row));
                ownerEvidence = PostPublicationOwnerHandoffJson.decodeResponse(cipher.decryptPostPublicationEvidence(row));
                baselinePayload = cipher.decryptBaseline(row);
            } catch (RuntimeException unavailable) { return null; }
            SourceLineage authorization = lineage.enriched(session, input);
            if (authorization.state() != SourceLineage.State.VERIFIED
                    || !authorization.receiptId().equals(row.getString("receiptId"))
                    || !authorization.eventCommitment().equals(row.getString("enrichedCommitment"))
                    || !sameInput(input, restored.event())
                    || !postPublicationAuthorityCurrent(row, now)
                    || ownerEvidence.status() != PostPublicationOwnerHandoffResponse.Status.VERIFIED
                    || ownerEvidence.envelope().kind() != PostPublicationOwnerHandoffResponse.ResultKind.ENGINE_RESULT
                    || !Objects.equals(row.getString("postPublicationRequestDigest"), ownerEvidence.requestDigest())
                    || !Objects.equals(row.getString("postPublicationEvidenceDigest"), ownerEvidence.evidenceDigest())
                    || !Objects.equals(row.getList("postPublicationEvidenceReferences", String.class), ownerEvidence.evidenceReferences())) {
                return null;
            }
            String leaseId = java.util.UUID.randomUUID().toString();
            var stateFilter = switch (state) {
                case "PENDING", "RETRYABLE" -> and(eq("laterAssessmentState", state),
                        or(lte("laterAssessmentNextAttemptAt", nowDate), exists("laterAssessmentNextAttemptAt", false)));
                default -> and(eq("laterAssessmentState", "LEASED"),
                        eq("laterAssessmentLeaseId", row.getString("laterAssessmentLeaseId")),
                        lte("laterAssessmentLeaseUntil", nowDate));
            };
            var claimed = db.getCollection(OCCURRENCES).updateOne(session,
                    and(eq("_id", id), eq("state", "PUBLISHED"), eq("postPublicationState", "COMPLETE"), stateFilter,
                            lt("laterAssessmentAttempts", 8), gt("expiresAt", nowDate), gt("postPublicationValidUntil", nowDate)),
                    combine(set("laterAssessmentState", "LEASED"), inc("laterAssessmentAttempts", 1),
                            set("laterAssessmentLeaseId", leaseId), set("laterAssessmentLeaseUntil", Date.from(now.plusSeconds(30))),
                            unset("laterAssessmentNextAttemptAt")));
            if (claimed.getModifiedCount() != 1) { return null; }
            Instant deadline = handoffDeadline.toInstant();
            if (validUntil.toInstant().isBefore(deadline)) { deadline = validUntil.toInstant(); }
            if (expiry.toInstant().isBefore(deadline)) { deadline = expiry.toInstant(); }
            SourceOccurrenceAccess.Reference reference = new SourceOccurrenceAccess.Reference(restored.event().eventId(),
                    restored.event().createdAt(), row.getString("fingerprint"));
            return new LaterAssessmentClaim(id, leaseId, authorization, input, reference, restored.event(), baselinePayload,
                    ownerEvidence, deadline);
        }, null);
    }

    /** Releases only the current fenced claim; transient runtime/provider failures retain bounded retryability. */
    public void retryLaterRiskAssessment(String id, String leaseId, String safeCode) {
        if (id == null || leaseId == null || !Set.of("ASSESSMENT_RUNTIME_UNAVAILABLE", "ASSESSMENT_EVIDENCE_PENDING",
                "ASSESSMENT_EXECUTION_FAILED").contains(safeCode)) { throw invalid(); }
        transaction(session -> {
            Document row = db.getCollection(OCCURRENCES).find(session, eq("_id", id)).first();
            if (row == null || !"LEASED".equals(row.getString("laterAssessmentState"))
                    || !Objects.equals(leaseId, row.getString("laterAssessmentLeaseId"))) { return null; }
            Instant now = clock.instant();
            Date expiry = row.getDate("expiresAt");
            Date validUntil = row.getDate("postPublicationValidUntil");
            int attempts = row.getInteger("laterAssessmentAttempts", 0);
            boolean expired = expiry == null || !expiry.toInstant().isAfter(now)
                    || validUntil == null || !validUntil.toInstant().isAfter(now);
            String nextState = expired ? "EXPIRED" : attempts >= 8 ? "EXHAUSTED" : "RETRYABLE";
            long delay = Math.min(60, 2L << Math.min(5, Math.max(0, attempts - 1)));
            var updates = combine(set("laterAssessmentState", nextState), unset("laterAssessmentLeaseId"),
                    unset("laterAssessmentLeaseUntil"),
                    "RETRYABLE".equals(nextState) ? set("laterAssessmentNextAttemptAt", Date.from(now.plusSeconds(delay)))
                            : unset("laterAssessmentNextAttemptAt"));
            db.getCollection(OCCURRENCES).updateOne(session,
                    and(eq("_id", id), eq("laterAssessmentState", "LEASED"), eq("laterAssessmentLeaseId", leaseId)), updates);
            return null;
        });
    }

    public void terminalizeLaterRiskAssessment(String id, String leaseId, LaterAssessmentWriteStatus status) {
        if (id == null || leaseId == null || status == null
                || !Set.of(LaterAssessmentWriteStatus.DENIED, LaterAssessmentWriteStatus.CONFLICT,
                        LaterAssessmentWriteStatus.EXPIRED).contains(status)) { throw invalid(); }
        String proposedTerminal = status.name();
        transaction(session -> {
            Document row = db.getCollection(OCCURRENCES).find(session, eq("_id", id)).first();
            if (row == null || !"LEASED".equals(row.getString("laterAssessmentState"))
                    || !Objects.equals(leaseId, row.getString("laterAssessmentLeaseId"))) { return null; }
            Date now = Date.from(clock.instant());
            Date expiry = row.getDate("expiresAt");
            Date validUntil = row.getDate("postPublicationValidUntil");
            String terminal = expiry == null || !expiry.after(now) || validUntil == null || !validUntil.after(now)
                    ? "EXPIRED" : proposedTerminal;
            db.getCollection(OCCURRENCES).updateOne(session,
                    and(eq("_id", id), eq("laterAssessmentState", "LEASED"), eq("laterAssessmentLeaseId", leaseId),
                            gt("laterAssessmentLeaseUntil", now)),
                    combine(set("laterAssessmentState", terminal), unset("laterAssessmentLeaseId"),
                            unset("laterAssessmentLeaseUntil"), unset("laterAssessmentNextAttemptAt")));
            return null;
        });
    }

    /** Claims only an exact, durable initial occurrence and rechecks its current signed source authority. */
    public PostPublicationHandoffClaim claimPostPublicationHandoff(String id) {
        if (id == null) { return null; }
        return transactionValue(session -> {
            Document row = db.getCollection(OCCURRENCES).find(session, eq("_id", id)).first();
            if (row == null || !"PUBLISHED".equals(row.getString("state")) || !INITIAL_RUN.equals(row.getString("runId"))) { return null; }
            Instant now = clock.instant();
            Date nowDate = Date.from(now);
            Date deadline = row.getDate("postPublicationDeadline");
            Date expiresAt = row.getDate("expiresAt");
            Date nextAttemptAt = row.getDate("postPublicationNextAttemptAt");
            String state = row.getString("postPublicationState");
            Date oldLeaseUntil = row.getDate("postPublicationLeaseUntil");
            if (deadline == null || !deadline.toInstant().isAfter(now) || expiresAt == null || !expiresAt.toInstant().isAfter(now)
                    || row.getInteger("postPublicationAttempts", 0) >= 8
                    || "PENDING".equals(state) && nextAttemptAt != null && nextAttemptAt.toInstant().isAfter(now)
                    || "LEASED".equals(state) && (oldLeaseUntil == null || oldLeaseUntil.toInstant().isAfter(now))
                    || state == null || !Set.of("PENDING", "AUTHORIZED", "LEASED").contains(state)) { return null; }
            Result restored = restore(session, row, row.getString("receiptId"), row.getString("enrichedCommitment"));
            if (restored.status() != Status.PUBLISHED || restored.event() == null) { return null; }
            SourceLineage authorization = lineage.recoverEnriched(row.getString("receiptId"), row.getString("enrichedCommitment"));
            if (authorization.state() != SourceLineage.State.VERIFIED || !authorization.receiptId().equals(row.getString("receiptId"))) {
                return null;
            }
            String leaseId = java.util.UUID.randomUUID().toString();
            var stateFilter = switch (state) {
                case "PENDING" -> and(eq("postPublicationState", "PENDING"),
                        or(lte("postPublicationNextAttemptAt", nowDate), exists("postPublicationNextAttemptAt", false)));
                case "AUTHORIZED" -> eq("postPublicationState", "AUTHORIZED");
                default -> and(eq("postPublicationState", "LEASED"), eq("postPublicationLeaseId", row.getString("postPublicationLeaseId")),
                        lte("postPublicationLeaseUntil", nowDate));
            };
            var claimed = db.getCollection(OCCURRENCES).updateOne(session,
                    and(eq("_id", id), eq("state", "PUBLISHED"), stateFilter,
                            lt("postPublicationAttempts", 8), gt("postPublicationDeadline", nowDate), gt("expiresAt", nowDate)),
                    combine(set("postPublicationState", "LEASED"), inc("postPublicationAttempts", 1),
                            set("postPublicationLeaseId", leaseId), set("postPublicationLeaseUntil", Date.from(now.plusSeconds(30)))));
            if (claimed.getModifiedCount() != 1) { return null; }
            return new PostPublicationHandoffClaim(id, leaseId, authorization,
                    new SourceOccurrenceAccess.Reference(restored.event().eventId(), restored.event().createdAt(), row.getString("fingerprint")),
                    restored.event(), deadline.toInstant());
        }, null);
    }

    /** Stores an authenticated owner handoff without treating it as engine evidence. */
    public boolean authorizePostPublicationHandoff(
            String id,
            String leaseId,
            PostPublicationOwnerHandoffRequest request,
            PostPublicationOwnerHandoffResponse response
    ) {
        if (id == null || leaseId == null || request == null || response == null
                || response.status() != PostPublicationOwnerHandoffResponse.Status.VERIFIED
                || response.envelope().kind() != PostPublicationOwnerHandoffResponse.ResultKind.HANDOFF_STATUS
                || !request.readRequests().isEmpty() || !request.digest().equals(response.requestDigest())) { return false; }
        return persistPostPublicationHandoff(id, leaseId, request, response, false);
    }

    /** Persists a complete exact owner-read result and its durable evidence binding. */
    public boolean completePostPublicationHandoff(
            String id,
            String leaseId,
            PostPublicationOwnerHandoffRequest request,
            PostPublicationOwnerHandoffResponse response
    ) {
        if (id == null || leaseId == null || request == null || response == null
                || response.status() != PostPublicationOwnerHandoffResponse.Status.VERIFIED
                || response.envelope().kind() != PostPublicationOwnerHandoffResponse.ResultKind.ENGINE_RESULT
                || request.readRequests().isEmpty() || !request.digest().equals(response.requestDigest())
                || request.readRequests().size() != response.envelope().engineResults().size()
                || response.envelope().engineResults().stream().anyMatch(result -> request.readRequests().stream()
                    .noneMatch(result::matches))) { return false; }
        return persistPostPublicationHandoff(id, leaseId, request, response, true);
    }

    private boolean persistPostPublicationHandoff(
            String id, String leaseId, PostPublicationOwnerHandoffRequest request,
            PostPublicationOwnerHandoffResponse response, boolean evidenceComplete
    ) {
        Instant verifiedAt = response.verifiedAt();
        Instant validUntil = response.validUntil();
        if (verifiedAt == null || validUntil == null || !validUntil.isAfter(verifiedAt)) { return false; }
        String requestDigest = request.digest();
        String evidenceDigest = evidenceComplete ? response.evidenceDigest() : null;
        List<String> evidenceReferences = evidenceComplete ? response.evidenceReferences() : List.of();
        if (evidenceComplete && (evidenceReferences.isEmpty() || evidenceReferences.size() > 6)) { return false; }
        return transactionValue(session -> {
            Document row = db.getCollection(OCCURRENCES).find(session, eq("_id", id)).first();
            if (row == null) { return false; }
            String terminalState = evidenceComplete ? "COMPLETE" : "AUTHORIZED";
            if (terminalState.equals(row.getString("postPublicationState"))) {
                Date storedVerifiedAt = row.getDate("postPublicationVerifiedAt");
                Date storedValidUntil = row.getDate("postPublicationValidUntil");
                return requestDigest.equals(row.getString("postPublicationRequestDigest"))
                        && Objects.equals(evidenceDigest, row.getString("postPublicationEvidenceDigest"))
                        && Objects.equals(evidenceReferences, row.getList("postPublicationEvidenceReferences", String.class))
                        && storedVerifiedAt != null && storedVerifiedAt.toInstant().equals(verifiedAt)
                        && storedValidUntil != null && storedValidUntil.toInstant().equals(validUntil);
            }
            if (!"LEASED".equals(row.getString("postPublicationState")) || !leaseId.equals(row.getString("postPublicationLeaseId"))) {
                return false;
            }
            Instant now = clock.instant();
            Date deadlineDate = row.getDate("postPublicationDeadline");
            Date expiryDate = row.getDate("expiresAt");
            if (deadlineDate == null || expiryDate == null || !now.isBefore(deadlineDate.toInstant())
                    || !now.isBefore(expiryDate.toInstant()) || !now.isBefore(validUntil)
                    || verifiedAt.isAfter(now) || verifiedAt.isAfter(deadlineDate.toInstant())
                    || validUntil.isAfter(deadlineDate.toInstant())) {
                db.getCollection(OCCURRENCES).updateOne(session,
                        and(eq("_id", id), eq("postPublicationState", "LEASED"), eq("postPublicationLeaseId", leaseId)),
                        combine(set("postPublicationState", "EXPIRED"), unset("postPublicationLeaseId"), unset("postPublicationLeaseUntil")));
                return false;
            }
            Result restored = restore(session, row, row.getString("receiptId"), row.getString("enrichedCommitment"));
            SourceLineage authorization = lineage.recoverEnriched(session, row.getString("receiptId"), row.getString("enrichedCommitment"));
            if (restored.status() != Status.PUBLISHED || restored.event() == null
                    || authorization.state() != SourceLineage.State.VERIFIED) { return false; }
            SourceOccurrenceAccess.Reference reference = new SourceOccurrenceAccess.Reference(restored.event().eventId(),
                    restored.event().createdAt(), row.getString("fingerprint"));
            PostPublicationOwnerHandoffRequest durableBinding = PostPublicationOwnerHandoffRequest.from(
                    authorization, reference, restored.event(), deadlineDate.toInstant());
            if (!durableBinding.occurrenceDigest().equals(request.occurrenceDigest())
                    || !request.matches(authorization.source())
                    || !request.occurrenceReference().equals(reference)
                    || !request.engines().equals(durableBinding.engines())) { return false; }
            Document encryptedEvidence = null;
            if (evidenceComplete) {
                try {
                    encryptedEvidence = new Document(row);
                    encryptedEvidence.put("postPublicationRequestDigest", requestDigest);
                    encryptedEvidence.put("postPublicationVerifiedAt", Date.from(verifiedAt));
                    encryptedEvidence.put("postPublicationValidUntil", Date.from(validUntil));
                    encryptedEvidence.put("postPublicationEvidenceDigest", evidenceDigest);
                    cipher.encryptPostPublicationEvidence(encryptedEvidence, PostPublicationOwnerHandoffJson.encodeResponse(response));
                } catch (RuntimeException invalidEvidence) { return false; }
            }
            var updated = db.getCollection(OCCURRENCES).updateOne(session,
                    and(eq("_id", id), eq("state", "PUBLISHED"), eq("postPublicationState", "LEASED"),
                            eq("postPublicationLeaseId", leaseId), gt("postPublicationLeaseUntil", Date.from(now)),
                            gt("postPublicationDeadline", Date.from(now)), gt("expiresAt", Date.from(now))),
                    combine(set("postPublicationState", terminalState), set("postPublicationRequestDigest", requestDigest),
                            set("postPublicationVerifiedAt", Date.from(verifiedAt)),
                            set("postPublicationValidUntil", Date.from(validUntil)),
                            evidenceComplete ? set("postPublicationEvidenceDigest", evidenceDigest) : unset("postPublicationEvidenceDigest"),
                            evidenceComplete ? set("postPublicationEvidenceReferences", evidenceReferences) : unset("postPublicationEvidenceReferences"),
                            evidenceComplete ? set("postPublicationEvidenceKeyId", encryptedEvidence.getString("postPublicationEvidenceKeyId"))
                                    : unset("postPublicationEvidenceKeyId"),
                            evidenceComplete ? set("postPublicationEvidenceNonce", encryptedEvidence.get("postPublicationEvidenceNonce"))
                                    : unset("postPublicationEvidenceNonce"),
                            evidenceComplete ? set("postPublicationEvidenceCiphertext", encryptedEvidence.get("postPublicationEvidenceCiphertext"))
                                    : unset("postPublicationEvidenceCiphertext"),
                            unset("postPublicationNextAttemptAt"),
                            unset("postPublicationLeaseId"), unset("postPublicationLeaseUntil")));
            return updated.getModifiedCount() == 1;
        }, false);
    }

    /** Retries transient owner lag with a finite lease, deadline, backoff and attempt limit. */
    public void retryPostPublicationHandoff(String id, String leaseId, String safeCode) {
        if (!Set.of("OWNER_HANDOFF_UNAVAILABLE", "OWNER_HANDOFF_PENDING").contains(safeCode)) { throw invalid(); }
        transaction(session -> {
            Document row = db.getCollection(OCCURRENCES).find(session, eq("_id", id)).first();
            if (row == null || !"LEASED".equals(row.getString("postPublicationState"))
                    || !Objects.equals(leaseId, row.getString("postPublicationLeaseId"))) { return null; }
            Instant now = clock.instant();
            int attempts = row.getInteger("postPublicationAttempts", 0);
            Date deadline = row.getDate("postPublicationDeadline");
            Date expiry = row.getDate("expiresAt");
            boolean expired = deadline == null || !deadline.toInstant().isAfter(now)
                    || expiry == null || !expiry.toInstant().isAfter(now);
            boolean exhausted = attempts >= 8;
            long delay = Math.min(60, 2L << Math.min(5, Math.max(0, attempts - 1)));
            var updates = expired
                    ? combine(set("postPublicationState", "EXPIRED"), unset("postPublicationLeaseId"), unset("postPublicationLeaseUntil"))
                    : exhausted
                    ? combine(set("postPublicationState", "EXHAUSTED"), unset("postPublicationLeaseId"), unset("postPublicationLeaseUntil"))
                    : combine(set("postPublicationState", "PENDING"), set("postPublicationNextAttemptAt", Date.from(now.plusSeconds(delay))),
                            unset("postPublicationLeaseId"), unset("postPublicationLeaseUntil"));
            db.getCollection(OCCURRENCES).updateOne(session,
                    and(eq("_id", id), eq("postPublicationState", "LEASED"), eq("postPublicationLeaseId", leaseId)), updates);
            return null;
        });
    }

    /** Caller or exact occurrence conflicts are terminal and cannot be retried under a changed binding. */
    public void denyPostPublicationHandoff(String id, String leaseId, boolean conflict) {
        transaction(session -> {
            Instant now = clock.instant();
            Document row = db.getCollection(OCCURRENCES).find(session, eq("_id", id)).first();
            if (row == null || !"LEASED".equals(row.getString("postPublicationState"))
                    || !Objects.equals(leaseId, row.getString("postPublicationLeaseId"))) { return null; }
            Date deadline = row.getDate("postPublicationDeadline");
            Date expiry = row.getDate("expiresAt");
            String terminal = deadline == null || expiry == null || !deadline.toInstant().isAfter(now)
                    || !expiry.toInstant().isAfter(now) ? "EXPIRED" : conflict ? "CONFLICT" : "DENIED";
            db.getCollection(OCCURRENCES).updateOne(session,
                    and(eq("_id", id), eq("postPublicationState", "LEASED"), eq("postPublicationLeaseId", leaseId),
                            gt("postPublicationLeaseUntil", Date.from(now))),
                    combine(set("postPublicationState", terminal),
                            unset("postPublicationLeaseId"), unset("postPublicationLeaseUntil")));
            return null;
        });
    }

    public Result recordPublishFailure(String id, String claimId, String safeCode) {
        if (!Set.of("BROKER_PUBLISH_FAILED", "BROKER_ACK_UNRESOLVED").contains(safeCode)) { return result(Status.CONFLICT); }
        return transaction(session -> {
            Document row = db.getCollection(OCCURRENCES).find(session, eq("_id", id)).first();
            if (row == null || !"PUBLISHING".equals(row.getString("state")) || !Objects.equals(claimId, row.getString("leaseId"))) {
                return result(Status.UNAVAILABLE);
            }
            boolean exhausted = row.getInteger("attempts") >= 8;
            Instant now = clock.instant();
            long delay = Math.min(300, 15L << Math.min(4, Math.max(0, row.getInteger("attempts") - 1)));
            var updates = exhausted
                    ? combine(set("state", "RETRY_EXHAUSTED"), set("lastAttemptCode", safeCode), unset("leaseId"), unset("leaseUntil"))
                    : combine(set("state", "PENDING"), set("lastAttemptCode", safeCode), set("nextAttemptAt", Date.from(now.plusSeconds(delay))),
                            unset("leaseId"), unset("leaseUntil"));
            if (db.getCollection(OCCURRENCES).updateOne(session, and(eq("_id", id), eq("state", "PUBLISHING"), eq("leaseId", claimId)), updates)
                    .getModifiedCount() != 1) { return result(Status.UNAVAILABLE); }
            return result(exhausted ? Status.RETRY_EXHAUSTED : Status.PENDING);
        });
    }

    /** Controlled internal reconciliation; never exposed as an unauthenticated HTTP operation. */
    public Result redrive(String id, RedriveReason reason) {
        Objects.requireNonNull(reason, "SOURCE_OCCURRENCE_REDRIVE_REASON_REQUIRED");
        return transaction(session -> {
            Document row = db.getCollection(OCCURRENCES).find(session, eq("_id", id)).first();
            if (row == null || !"RETRY_EXHAUSTED".equals(row.getString("state"))) { return result(Status.UNAVAILABLE); }
            Result verified = restore(session, row, row.getString("receiptId"), row.getString("enrichedCommitment"));
            if (verified.status != Status.RETRY_EXHAUSTED) { return verified; }
            int epoch = row.getInteger("recoveryEpoch", 0);
            if (epoch >= 3) { return result(Status.UNAVAILABLE); }
            if (db.getCollection(OCCURRENCES).updateOne(session, and(eq("_id", id), eq("state", "RETRY_EXHAUSTED"),
                    or(lt("recoveryEpoch", 3), exists("recoveryEpoch", false))),
                    combine(set("state", "PENDING"), set("attempts", 0), set("recoveryEpoch", epoch + 1),
                            set("nextAttemptAt", Date.from(clock.instant())), set("lastRedriveAt", Date.from(clock.instant())),
                            set("redriveReason", reason.name()), unset("lastAttemptCode")))
                    .getModifiedCount() != 1) { return result(Status.UNAVAILABLE); }
            return new Result(Status.PENDING, id, verified.event);
        });
    }

    public Lookup lookup(TransactionScoredEvent event, SourceLineage authorization) {
        try {
            return lookup(new SourceOccurrenceAccess.Reference(event.eventId(), event.createdAt(), SourceScoredOccurrence.fingerprint(event)), authorization);
        } catch (RuntimeException unavailable) { return absent(); }
    }

    /** Returns a view bound to the owner's expected signed purpose and audience. */
    public SourceOccurrenceAccess readOnly(SourceSignatureVerifier.Context expectedContext) {
        Objects.requireNonNull(expectedContext, "SOURCE_OCCURRENCE_CONTEXT_REQUIRED");
        return new SourceOccurrenceAccess() {
            @Override public Optional<SourceScoredOccurrence> find(SourceLineage authorization,
                                                                   SourceOccurrenceAccess.Reference occurrence) {
                return Optional.ofNullable(resolve(authorization, occurrence).occurrence());
            }

            @Override public Resolution resolve(SourceLineage authorization,
                                                SourceOccurrenceAccess.Reference occurrence) {
                if (authorization == null || authorization.state() != SourceLineage.State.VERIFIED || occurrence == null
                        || !expectedContext.purpose().equals(authorization.source().purpose())
                        || !expectedContext.audience().equals(authorization.source().audience())) {
                    return Resolution.unavailable();
                }
                Lookup lookup = MongoSourceOccurrenceStore.this.lookup(occurrence, authorization);
                return switch (lookup.state()) {
                    case VERIFIED -> Resolution.verified(lookup.binding());
                    case ORDER_PENDING -> Resolution.pending();
                    case CONFLICT -> Resolution.conflict();
                    case REVOKED, UNAVAILABLE, UNVERIFIED -> Resolution.unavailable();
                };
            }

            @Override public Resolution resolve(SourceLineage authorization,
                                                SourceOccurrenceAccess.Reference occurrence,
                                                Duration remainingBudget) {
                if (authorization == null || authorization.state() != SourceLineage.State.VERIFIED || occurrence == null
                        || !expectedContext.purpose().equals(authorization.source().purpose())
                        || !expectedContext.audience().equals(authorization.source().audience())
                        || remainingBudget == null || remainingBudget.isZero() || remainingBudget.isNegative()) {
                    return Resolution.unavailable();
                }
                Lookup lookup = MongoSourceOccurrenceStore.this.lookup(occurrence, authorization, remainingBudget);
                return switch (lookup.state()) {
                    case VERIFIED -> Resolution.verified(lookup.binding());
                    case ORDER_PENDING -> Resolution.pending();
                    case CONFLICT -> Resolution.conflict();
                    case REVOKED, UNAVAILABLE, UNVERIFIED -> Resolution.unavailable();
                };
            }
        };
    }

    /** Creates a read surface that rechecks signed lineage and exact occurrence identity on each access. */
    public SourceLaterRiskAssessmentAccess laterRiskAssessmentReadOnly(SourceSignatureVerifier.Context expectedContext) {
        Objects.requireNonNull(expectedContext, "SOURCE_LATER_RISK_CONTEXT_REQUIRED");
        return (authorization, occurrence) -> {
            if (authorization == null || authorization.state() != SourceLineage.State.VERIFIED || occurrence == null
                    || !expectedContext.purpose().equals(authorization.source().purpose())
                    || !expectedContext.audience().equals(authorization.source().audience())) {
                return SourceLaterRiskAssessmentAccess.Resolution.unavailable();
            }
            return transactionValue(session -> {
                SourceLineage current = lineage.recoverEnriched(session, authorization.receiptId(), authorization.eventCommitment());
                if (current.state() == SourceLineage.State.CONFLICT) {
                    return new SourceLaterRiskAssessmentAccess.Resolution(SourceLaterRiskAssessmentAccess.State.CONFLICT, null);
                }
                if (current.state() != SourceLineage.State.VERIFIED || !current.source().equals(authorization.source())
                        || !current.eventCommitment().equals(authorization.eventCommitment())) {
                    return SourceLaterRiskAssessmentAccess.Resolution.unavailable();
                }
                Document row = db.getCollection(OCCURRENCES).find(session,
                        eq("_id", runKey(current.receiptId(), INITIAL_RUN))).first();
                if (row == null) { return SourceLaterRiskAssessmentAccess.Resolution.pending(); }
                if (!matchesOccurrence(row, current, occurrence) || !INITIAL_RUN.equals(row.getString("runId"))) {
                    return new SourceLaterRiskAssessmentAccess.Resolution(SourceLaterRiskAssessmentAccess.State.CONFLICT, null);
                }
                Date expiry = row.getDate("expiresAt");
                Instant now = clock.instant();
                if (expiry == null || !expiry.toInstant().isAfter(now) || "EXPIRED".equals(row.getString("state"))
                        || "EXPIRED".equals(row.getString("laterAssessmentState"))) {
                    return new SourceLaterRiskAssessmentAccess.Resolution(SourceLaterRiskAssessmentAccess.State.EXPIRED, null);
                }
                if ("RETRY_EXHAUSTED".equals(row.getString("state"))) {
                    return new SourceLaterRiskAssessmentAccess.Resolution(SourceLaterRiskAssessmentAccess.State.EXHAUSTED, null);
                }
                String handoffState = row.getString("postPublicationState");
                Optional<SourceLaterRiskAssessmentAccess.Resolution> terminal = terminalPostPublicationResolution(handoffState);
                if (terminal.isPresent()) { return terminal.orElseThrow(); }
                if ("COMPLETE".equals(handoffState) && !postPublicationAuthorityCurrent(row, now)) {
                    return new SourceLaterRiskAssessmentAccess.Resolution(SourceLaterRiskAssessmentAccess.State.EXPIRED, null);
                }
                Date handoffDeadline = row.getDate("postPublicationDeadline");
                if (handoffDeadline != null && !handoffDeadline.toInstant().isAfter(now)
                        && ("PENDING".equals(handoffState) || "LEASED".equals(handoffState))) {
                    return new SourceLaterRiskAssessmentAccess.Resolution(SourceLaterRiskAssessmentAccess.State.EXPIRED, null);
                }
                if (!"PUBLISHED".equals(row.getString("state"))) {
                    return "PENDING".equals(row.getString("state")) || "PUBLISHING".equals(row.getString("state"))
                            ? SourceLaterRiskAssessmentAccess.Resolution.pending()
                            : SourceLaterRiskAssessmentAccess.Resolution.unavailable();
                }
                if (!"COMPLETE".equals(handoffState)) {
                    return "WAITING_PUBLICATION".equals(handoffState) || "PENDING".equals(handoffState)
                            || "LEASED".equals(handoffState) || "AUTHORIZED".equals(handoffState)
                            ? SourceLaterRiskAssessmentAccess.Resolution.pending()
                            : new SourceLaterRiskAssessmentAccess.Resolution(SourceLaterRiskAssessmentAccess.State.FAILED, null);
                }
                String assessmentState = row.getString("laterAssessmentState");
                switch (assessmentState == null ? "PENDING" : assessmentState) {
                    case "PENDING", "RETRYABLE", "LEASED" -> { return SourceLaterRiskAssessmentAccess.Resolution.pending(); }
                    case "DENIED" -> { return new SourceLaterRiskAssessmentAccess.Resolution(
                            SourceLaterRiskAssessmentAccess.State.DENIED, null); }
                    case "CONFLICT" -> { return new SourceLaterRiskAssessmentAccess.Resolution(
                            SourceLaterRiskAssessmentAccess.State.CONFLICT, null); }
                    case "EXHAUSTED" -> { return new SourceLaterRiskAssessmentAccess.Resolution(
                            SourceLaterRiskAssessmentAccess.State.EXHAUSTED, null); }
                    case "EXPIRED" -> { return new SourceLaterRiskAssessmentAccess.Resolution(
                            SourceLaterRiskAssessmentAccess.State.EXPIRED, null); }
                    case "COMMITTED" -> { }
                    default -> { return SourceLaterRiskAssessmentAccess.Resolution.unavailable(); }
                }
                Result restored = restore(session, row, current.receiptId(), current.eventCommitment());
                if (restored.status() != Status.PUBLISHED || restored.event() == null) {
                    return SourceLaterRiskAssessmentAccess.Resolution.unavailable();
                }
                LaterRiskAssessment assessment = LaterRiskAssessmentJson.decode(cipher.decryptLaterAssessment(row));
                if (!assessmentMatchesRow(assessment, current, row)) {
                    return new SourceLaterRiskAssessmentAccess.Resolution(SourceLaterRiskAssessmentAccess.State.CONFLICT, null);
                }
                return SourceLaterRiskAssessmentAccess.Resolution.of(assessment);
            }, SourceLaterRiskAssessmentAccess.Resolution.unavailable());
        };
    }

    static Optional<SourceLaterRiskAssessmentAccess.Resolution> terminalPostPublicationResolution(String handoffState) {
        return switch (handoffState == null ? "" : handoffState) {
            case "NOT_APPLICABLE" -> Optional.of(SourceLaterRiskAssessmentAccess.Resolution.notApplicable());
            case "DENIED" -> Optional.of(new SourceLaterRiskAssessmentAccess.Resolution(
                    SourceLaterRiskAssessmentAccess.State.DENIED, null));
            case "CONFLICT" -> Optional.of(new SourceLaterRiskAssessmentAccess.Resolution(
                    SourceLaterRiskAssessmentAccess.State.CONFLICT, null));
            case "EXHAUSTED" -> Optional.of(new SourceLaterRiskAssessmentAccess.Resolution(
                    SourceLaterRiskAssessmentAccess.State.EXHAUSTED, null));
            case "EXPIRED" -> Optional.of(new SourceLaterRiskAssessmentAccess.Resolution(
                    SourceLaterRiskAssessmentAccess.State.EXPIRED, null));
            default -> Optional.empty();
        };
    }

    static boolean postPublicationAuthorityCurrent(Document row, Instant now) {
        if (row == null || now == null) { return false; }
        Date verifiedAt = row.getDate("postPublicationVerifiedAt");
        Date validUntil = row.getDate("postPublicationValidUntil");
        String requestDigest = row.getString("postPublicationRequestDigest");
        String evidenceDigest = row.getString("postPublicationEvidenceDigest");
        List<String> evidenceReferences = row.getList("postPublicationEvidenceReferences", String.class);
        return "COMPLETE".equals(row.getString("postPublicationState"))
                && requestDigest != null && requestDigest.matches("[0-9a-f]{64}")
                && evidenceDigest != null && evidenceDigest.matches("[0-9a-f]{64}")
                && evidenceReferences != null && !evidenceReferences.isEmpty()
                && evidenceReferences.size() <= 6
                && verifiedAt != null && validUntil != null
                && !verifiedAt.toInstant().isAfter(now) && now.isBefore(validUntil.toInstant());
    }

    private Optional<PostPublicationOwnerHandoffResponse> storedOwnerEvidence(Document row) {
        try {
            PostPublicationOwnerHandoffResponse response = PostPublicationOwnerHandoffJson.decodeResponse(
                    cipher.decryptPostPublicationEvidence(row));
            Date verifiedAt = row.getDate("postPublicationVerifiedAt");
            Date validUntil = row.getDate("postPublicationValidUntil");
            boolean exact = response.status() == PostPublicationOwnerHandoffResponse.Status.VERIFIED
                    && response.envelope().kind() == PostPublicationOwnerHandoffResponse.ResultKind.ENGINE_RESULT
                    && Objects.equals(row.getString("postPublicationRequestDigest"), response.requestDigest())
                    && Objects.equals(row.getString("postPublicationEvidenceDigest"), response.evidenceDigest())
                    && Objects.equals(row.getList("postPublicationEvidenceReferences", String.class), response.evidenceReferences())
                    && verifiedAt != null && verifiedAt.toInstant().equals(response.verifiedAt())
                    && validUntil != null && validUntil.toInstant().equals(response.validUntil());
            return exact ? Optional.of(response) : Optional.empty();
        } catch (RuntimeException invalid) { return Optional.empty(); }
    }

    static LaterAssessmentWriteStatus validateAssessmentAgainstStoredOwnerEvidence(
            LaterRiskAssessment assessment,
            PostPublicationOwnerHandoffResponse response,
            Instant now
    ) {
        if (assessment == null || response == null || now == null
                || response.status() != PostPublicationOwnerHandoffResponse.Status.VERIFIED
                || response.envelope().kind() != PostPublicationOwnerHandoffResponse.ResultKind.ENGINE_RESULT
                || response.verifiedAt().isAfter(assessment.assessedAt())
                || !assessment.assessedAt().isBefore(response.validUntil())
                || assessment.committedAt().isAfter(now)
                || !assessment.committedAt().isBefore(response.validUntil())
                || !assessment.cutoffAt().isBefore(response.validUntil())) {
            return LaterAssessmentWriteStatus.EXPIRED;
        }
        for (PostPublicationOwnerHandoffResponse.EngineReadResult result : response.envelope().engineResults()) {
            if (result.readAt().isAfter(assessment.assessedAt()) || !assessment.assessedAt().isBefore(result.validUntil())
                    || !assessment.cutoffAt().isBefore(result.validUntil())) {
                return LaterAssessmentWriteStatus.EXPIRED;
            }
            LaterRiskAssessment.EngineOutcome outcome = assessment.engineOutcomes().stream()
                    .filter(candidate -> candidate.engineId().equals(result.engineId())).findFirst().orElse(null);
            if (outcome == null || outcome.outcome() != LaterRiskAssessment.Outcome.EVALUATED
                    || !Objects.equals(outcome.evidenceReference(), result.evidenceReference())
                    || !Objects.equals(outcome.evidenceAvailableAt(), result.inputAvailableAt())
                    || !Objects.equals(outcome.observedClassification(), result.category())
                    || outcome.evaluationStartedAt() == null || outcome.evaluatedAt() == null
                    || outcome.evaluationStartedAt().isBefore(result.readAt())
                    || outcome.evaluatedAt().isAfter(assessment.assessedAt())
                    || outcome.evidenceObservedAt().isAfter(result.cutoffAt())) {
                return LaterAssessmentWriteStatus.CONFLICT;
            }
        }
        Set<String> ownerEngineIds = response.envelope().engineResults().stream()
                .map(PostPublicationOwnerHandoffResponse.EngineReadResult::engineId)
                .collect(java.util.stream.Collectors.toUnmodifiableSet());
        for (LaterRiskAssessment.EngineOutcome outcome : assessment.engineOutcomes()) {
            boolean postPublicationEngine = FraudEngineIdentityContract.engineDefinitionFor(outcome.engineId())
                    .map(definition -> definition.executionPhase()
                            == FraudEngineIdentityContract.ExecutionPhase.POST_PUBLICATION)
                    .orElse(false);
            if (postPublicationEngine && outcome.outcome() == LaterRiskAssessment.Outcome.EVALUATED
                    && !ownerEngineIds.contains(outcome.engineId())) {
                return LaterAssessmentWriteStatus.CONFLICT;
            }
        }
        return LaterAssessmentWriteStatus.STORED;
    }

    /** Atomically commits one exact terminal assessment; same-content retries replay and changed content conflicts. */
    public LaterAssessmentWriteResult recordLaterRiskAssessment(
            TransactionEnrichedEvent input,
            SourceOccurrenceAccess.Reference occurrence,
            LaterRiskAssessment assessment
    ) {
        return recordLaterRiskAssessment(input, occurrence, assessment, null);
    }

    public LaterAssessmentWriteResult recordLaterRiskAssessment(LaterAssessmentClaim claim, LaterRiskAssessment assessment) {
        if (claim == null) { return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.DENIED, null); }
        return recordLaterRiskAssessment(claim.input(), claim.reference(), assessment, claim.leaseId());
    }

    private LaterAssessmentWriteResult recordLaterRiskAssessment(
            TransactionEnrichedEvent input,
            SourceOccurrenceAccess.Reference occurrence,
            LaterRiskAssessment assessment,
            String expectedLeaseId
    ) {
        if (input == null || occurrence == null || assessment == null) {
            return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.DENIED, null);
        }
        return transactionValue(session -> {
            SourceLineage authorization = lineage.enriched(session, input);
            if (authorization.state() != SourceLineage.State.VERIFIED) {
                return new LaterAssessmentWriteResult(authorization.state() == SourceLineage.State.CONFLICT
                        ? LaterAssessmentWriteStatus.CONFLICT : LaterAssessmentWriteStatus.DENIED, null);
            }
            Document row = db.getCollection(OCCURRENCES).find(session,
                    eq("_id", runKey(authorization.receiptId(), INITIAL_RUN))).first();
            if (row == null) { return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.UNAVAILABLE, null); }
            if (!"PUBLISHED".equals(row.getString("state")) || !"COMPLETE".equals(row.getString("postPublicationState"))
                    || !matchesOccurrence(row, authorization, occurrence)
                    || !assessmentMatchesRow(assessment, authorization, row)
                    || assessment.assessedAt().isAfter(clock.instant())) {
                return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.CONFLICT, null);
            }
            Instant now = clock.instant();
            if (!postPublicationAuthorityCurrent(row, now)) {
                return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.EXPIRED, null);
            }
            PostPublicationOwnerHandoffResponse ownerEvidence = storedOwnerEvidence(row).orElse(null);
            if (ownerEvidence == null) {
                return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.CONFLICT, null);
            }
            LaterAssessmentWriteStatus evidenceValidation = validateAssessmentAgainstStoredOwnerEvidence(
                    assessment, ownerEvidence, now);
            if (evidenceValidation != LaterAssessmentWriteStatus.STORED) {
                return new LaterAssessmentWriteResult(evidenceValidation, null);
            }
            Date expiry = row.getDate("expiresAt");
            if (expiry == null || !expiry.toInstant().isAfter(now)) {
                return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.EXPIRED, null);
            }

            byte[] payload = LaterRiskAssessmentJson.encode(assessment);
            String commitment = LaterRiskAssessmentJson.commitment(payload);
            String state = row.getString("laterAssessmentState");
            String existingCommitment = row.getString("laterAssessmentCommitment");
            var decision = LaterAssessmentPersistenceDecision.evaluate(state, existingCommitment, commitment,
                    expiry.toInstant(), now);
            if (decision == LaterAssessmentPersistenceDecision.Outcome.EXPIRED) {
                return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.EXPIRED, null);
            }
            if (decision == LaterAssessmentPersistenceDecision.Outcome.CONFLICT) {
                return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.CONFLICT, null);
            }
            if (decision == LaterAssessmentPersistenceDecision.Outcome.REPLAY) {
                if (row.get("laterAssessmentCiphertext") == null) {
                    return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.CONFLICT, null);
                }
                byte[] existingPayload = cipher.decryptLaterAssessment(row);
                if (!commitment.equals(LaterRiskAssessmentJson.commitment(existingPayload))) {
                    return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.CONFLICT, null);
                }
                return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.REPLAY, commitment);
            }

            String leaseId = expectedLeaseId;
            if ("LEASED".equals(state)) {
                Date leaseUntil = row.getDate("laterAssessmentLeaseUntil");
                if (leaseId == null || !leaseId.equals(row.getString("laterAssessmentLeaseId"))
                        || leaseUntil == null || !leaseUntil.toInstant().isAfter(now)) {
                    return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.UNAVAILABLE, null);
                }
            } else {
                if (leaseId != null || state != null && !Set.of("PENDING", "RETRYABLE").contains(state)) {
                    return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.UNAVAILABLE, null);
                }
                Date nextAttempt = row.getDate("laterAssessmentNextAttemptAt");
                int attempts = row.getInteger("laterAssessmentAttempts", 0);
                if (attempts >= 8 || nextAttempt != null && nextAttempt.toInstant().isAfter(now)) {
                    return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.UNAVAILABLE, null);
                }
                leaseId = java.util.UUID.randomUUID().toString();
                var acquired = db.getCollection(OCCURRENCES).updateOne(session,
                        and(eq("_id", row.getString("_id")), eq("state", "PUBLISHED"),
                                eq("postPublicationState", "COMPLETE"),
                                state == null ? exists("laterAssessmentState", false) : eq("laterAssessmentState", state),
                                exists("laterAssessmentCommitment", false), gt("expiresAt", Date.from(now)),
                                gt("postPublicationValidUntil", Date.from(now))),
                        combine(set("laterAssessmentState", "LEASED"), inc("laterAssessmentAttempts", 1),
                                set("laterAssessmentLeaseId", leaseId), set("laterAssessmentLeaseUntil", Date.from(now.plusSeconds(30))),
                                unset("laterAssessmentNextAttemptAt")));
                if (acquired.getModifiedCount() != 1) {
                    return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.UNAVAILABLE, null);
                }
                row.put("laterAssessmentState", "LEASED");
                row.put("laterAssessmentLeaseId", leaseId);
                row.put("laterAssessmentLeaseUntil", Date.from(now.plusSeconds(30)));
            }

            Document encrypted = new Document(row);
            cipher.encryptLaterAssessment(encrypted, payload);
            var update = db.getCollection(OCCURRENCES).updateOne(session,
                    and(eq("_id", row.getString("_id")), eq("state", "PUBLISHED"), eq("postPublicationState", "COMPLETE"),
                            eq("postPublicationRequestDigest", assessment.postPublicationHandoffDigest()),
                            eq("laterAssessmentState", "LEASED"), eq("laterAssessmentLeaseId", leaseId),
                            gt("laterAssessmentLeaseUntil", Date.from(now)), gt("expiresAt", Date.from(now)),
                            exists("laterAssessmentCommitment", false)),
                    combine(set("laterAssessmentState", "COMMITTED"),
                            unset("laterAssessmentLeaseId"), unset("laterAssessmentLeaseUntil"),
                            unset("laterAssessmentNextAttemptAt"),
                            set("laterAssessmentCommitment", encrypted.getString("laterAssessmentCommitment")),
                            set("laterAssessmentKeyId", encrypted.getString("laterAssessmentKeyId")),
                            set("laterAssessmentNonce", encrypted.get("laterAssessmentNonce")),
                            set("laterAssessmentCiphertext", encrypted.get("laterAssessmentCiphertext"))));
            if (update.getModifiedCount() == 1) { return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.STORED, commitment); }
            Document winner = db.getCollection(OCCURRENCES).find(session, eq("_id", row.getString("_id"))).first();
            if (winner == null) {
                return new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.EXPIRED, null);
            }
            var winnerDecision = LaterAssessmentPersistenceDecision.evaluate(winner.getString("laterAssessmentState"),
                    winner.getString("laterAssessmentCommitment"), commitment,
                    winner.getDate("expiresAt") == null ? null : winner.getDate("expiresAt").toInstant(), clock.instant());
            if (winnerDecision != LaterAssessmentPersistenceDecision.Outcome.REPLAY
                    || winner.get("laterAssessmentCiphertext") == null) {
                return new LaterAssessmentWriteResult(winnerDecision == LaterAssessmentPersistenceDecision.Outcome.EXPIRED
                        ? LaterAssessmentWriteStatus.EXPIRED : LaterAssessmentWriteStatus.CONFLICT, null);
            }
            byte[] winnerPayload = cipher.decryptLaterAssessment(winner);
            return commitment.equals(LaterRiskAssessmentJson.commitment(winnerPayload))
                    ? new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.REPLAY, commitment)
                    : new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.CONFLICT, null);
        }, new LaterAssessmentWriteResult(LaterAssessmentWriteStatus.UNAVAILABLE, null));
    }

    private Lookup lookup(SourceOccurrenceAccess.Reference occurrence, SourceLineage authorization) {
        return lookup(occurrence, authorization, null);
    }

    private Lookup lookup(SourceOccurrenceAccess.Reference occurrence, SourceLineage authorization,
                          Duration remainingBudget) {
        MongoOperationBudget budget;
        try { budget = remainingBudget == null ? null : MongoOperationBudget.starting(remainingBudget); }
        catch (RuntimeException expired) { return absent(); }
        try {
            if (authorization == null || authorization.state() != SourceLineage.State.VERIFIED) { return absent(); }
            MongoCollection<Document> occurrences = db.getCollection(OCCURRENCES);
            if (budget != null) { occurrences = budget.withTimeout(occurrences); }
            Document row = occurrences.find(and(eq("eventId", occurrence.eventId()),
                    eq("eventCreatedAt", occurrence.createdAt().toString()))).first();
            if (budget != null) { budget.check(); }
            if (row == null) { return new Lookup(SourceLineage.State.ORDER_PENDING, null); }
            if (!authorization.receiptId().equals(row.getString("receiptId"))
                    || !occurrence.fingerprint().equals(row.getString("fingerprint"))
                    || !authorization.eventCommitment().equals(row.getString("enrichedCommitment"))) {
                return mismatchOutcome(authorization, budget);
            }
            Result result = restore(row, authorization.receiptId(), authorization.eventCommitment(),
                    (receipt, commitment) -> budget == null ? lineage.recoverEnriched(receipt, commitment)
                            : lineage.recoverEnriched(receipt, commitment, budget.remaining()));
            if (budget != null) { budget.check(); }
            if (result.status == Status.PENDING || result.status == Status.PUBLISHING) {
                return new Lookup(SourceLineage.State.ORDER_PENDING, null);
            }
            if (result.status == Status.CONFLICT) { return mismatchOutcome(authorization, budget); }
            if (result.status != Status.PUBLISHED) { return absent(); }
            SourceLineage current = budget == null
                    ? lineage.recoverEnriched(row.getString("receiptId"), row.getString("enrichedCommitment"))
                    : lineage.recoverEnriched(row.getString("receiptId"), row.getString("enrichedCommitment"), budget.remaining());
            if (budget != null) { budget.check(); }
            if (current.state() != SourceLineage.State.VERIFIED) { return new Lookup(current.state(), null); }
            if (!current.source().equals(authorization.source())
                    || !current.eventCommitment().equals(authorization.eventCommitment())) {
                return absent();
            }
            return new Lookup(SourceLineage.State.VERIFIED, new SourceScoredOccurrence(current.source(), current.receiptId(),
                    current.eventCommitment(), occurrence.eventId(), occurrence.createdAt(), row.getString("fingerprint"), row.getString("runId"),
                    result.event == null ? SourceScoredOccurrence.engineIdentityCommitment(java.util.List.of())
                            : SourceScoredOccurrence.engineIdentityCommitment(result.event)));
        } catch (RuntimeException unavailable) {
            if (budget != null && (budget.expired() || MongoOperationBudget.isDeadlineFailure(unavailable))) {
                throw unavailable;
            }
            return absent();
        }
    }

    /** Only a current signed Source lineage contradiction is terminal; outbox drift is ambiguous. */
    private Lookup mismatchOutcome(SourceLineage authorization) {
        SourceLineage current = lineage.recoverEnriched(authorization.receiptId(), authorization.eventCommitment());
        return current.state() == SourceLineage.State.CONFLICT ? new Lookup(SourceLineage.State.CONFLICT, null)
                : current.state() == SourceLineage.State.VERIFIED ? absent() : new Lookup(current.state(), null);
    }

    private Lookup mismatchOutcome(SourceLineage authorization, MongoOperationBudget budget) {
        if (budget == null) { return mismatchOutcome(authorization); }
        try {
            SourceLineage current = lineage.recoverEnriched(authorization.receiptId(),
                    authorization.eventCommitment(), budget.remaining());
            budget.check();
            return current.state() == SourceLineage.State.CONFLICT ? new Lookup(SourceLineage.State.CONFLICT, null)
                    : current.state() == SourceLineage.State.VERIFIED ? absent() : new Lookup(current.state(), null);
        } catch (RuntimeException expired) {
            if (budget.expired() || MongoOperationBudget.isDeadlineFailure(expired)) { throw expired; }
            return absent();
        }
    }

    public List<String> pending(int limit) {
        bounded(limit);
        Date now = Date.from(clock.instant());
        return db.getCollection(OCCURRENCES).find(and(gt("expiresAt", now), or(
                        and(eq("state", "PENDING"), lt("attempts", 8), or(lte("nextAttemptAt", now), exists("nextAttemptAt", false))),
                        and(eq("state", "PUBLISHING"), lte("leaseUntil", now)))))
                .sort(new Document("expiresAt", 1)).limit(limit).map(row -> row.getString("_id")).into(new ArrayList<>());
    }

    public RecoveryHealth recoveryHealth() {
        Date now = Date.from(clock.instant());
        long pending = db.getCollection(OCCURRENCES).countDocuments(and(eq("state", "PENDING"), gt("expiresAt", now), lt("attempts", 8)));
        long publishing = db.getCollection(OCCURRENCES).countDocuments(and(eq("state", "PUBLISHING"), gt("expiresAt", now)));
        long exhausted = db.getCollection(OCCURRENCES).countDocuments(and(gt("expiresAt", now), or(
                eq("state", "RETRY_EXHAUSTED"), and(eq("state", "PENDING"), gte("attempts", 8)))));
        Document oldest = db.getCollection(OCCURRENCES).find(and(eq("state", "PENDING"), gt("expiresAt", now), lt("attempts", 8)))
                .sort(new Document("createdAt", 1)).projection(new Document("createdAt", 1)).first();
        long age = oldest == null ? 0 : Math.max(0, Duration.between(oldest.getDate("createdAt").toInstant(), clock.instant()).toSeconds());
        return new RecoveryHealth(pending, publishing, exhausted, age);
    }
    /** Ciphertext is removed after its explicit retention; the exact run/occurrence replay fence remains. */
    public int compactExpired(int limit) {
        bounded(limit);
        var rows = db.getCollection(OCCURRENCES).find(and(ne("state", "EXPIRED"), lte("expiresAt", Date.from(clock.instant()))))
                .limit(limit).into(new ArrayList<>());
        int count = 0;
        for (Document row : rows) {
            var updates = combine(set("state", "EXPIRED"), unset("ciphertext"), unset("nonce"), unset("keyId"),
                    unset("baselineCiphertext"), unset("baselineNonce"), unset("baselineKeyId"), unset("baselineCommitment"),
                    unset("laterAssessmentCiphertext"), unset("laterAssessmentNonce"), unset("laterAssessmentKeyId"));
            if (row.getString("laterAssessmentCommitment") != null) { updates = combine(updates, set("laterAssessmentState", "EXPIRED")); }
            count += (int) db.getCollection(OCCURRENCES).updateOne(
                    and(eq("_id", row.getString("_id")), lte("expiresAt", Date.from(clock.instant()))), updates).getModifiedCount();
        }
        return count;
    }

    /** Scoring-private read; only the exact retained initial occurrence after durable broker confirmation is eligible. */
    @Override
    public Optional<SourceBaselineEvaluationAccess.Snapshot> find(TransactionEnrichedEvent input,
                                                                  SourceOccurrenceAccess.Reference occurrence) {
        if (input == null || occurrence == null) { return Optional.empty(); }
        return transactionValue(session -> {
            SourceLineage authorization = lineage.enriched(session, input);
            if (authorization.state() != SourceLineage.State.VERIFIED) { return Optional.empty(); }
            Document row = db.getCollection(OCCURRENCES).find(session, eq("_id", runKey(authorization.receiptId(), INITIAL_RUN))).first();
            if (row == null || !"PUBLISHED".equals(row.getString("state")) || !INITIAL_RUN.equals(row.getString("runId"))
                    || !authorization.receiptId().equals(row.getString("receiptId"))
                    || !authorization.eventCommitment().equals(row.getString("enrichedCommitment"))
                    || !occurrence.eventId().equals(row.getString("eventId"))
                    || !occurrence.createdAt().toString().equals(row.getString("eventCreatedAt"))
                    || !occurrence.fingerprint().equals(row.getString("fingerprint"))
                    || row.getString("baselineCommitment") == null || row.get("baselineCiphertext") == null) {
                return Optional.empty();
            }
            Result restored = restore(session, row, authorization.receiptId(), authorization.eventCommitment());
            if (restored.status() != Status.PUBLISHED || restored.event() == null
                    || !occurrence.eventId().equals(restored.event().eventId())
                    || !occurrence.createdAt().equals(restored.event().createdAt())
                    || !occurrence.fingerprint().equals(SourceScoredOccurrence.fingerprint(restored.event()))) {
                return Optional.empty();
            }
            byte[] payload = cipher.decryptBaseline(row);
            return Optional.of(new SourceBaselineEvaluationAccess.Snapshot(row.getString("baselineCommitment"), payload));
        }, Optional.empty());
    }

    private Result restore(Document row, String authorizedReceipt) {
        return restore(row, authorizedReceipt, row.getString("enrichedCommitment"), lineage::recoverEnriched);
    }
    private Result restore(ClientSession session, Document row, String authorizedReceipt, String expectedCommitment) {
        return restore(row, authorizedReceipt, expectedCommitment,
                (receipt, commitment) -> lineage.recoverEnriched(session, receipt, commitment));
    }
    private Result restore(Document row, String authorizedReceipt, String expectedCommitment,
                           BiFunction<String, String, SourceLineage> currentLineage) {
        String state = row.getString("state");
        if ("CONFLICT".equals(state)) { return result(Status.CONFLICT); }
        if ("EXPIRED".equals(state)) { return result(Status.UNAVAILABLE); }
        String receiptId = row.getString("receiptId");
        String runId = row.getString("runId");
        try {
            if (!Set.of(1, 2).contains(row.getInteger("schemaVersion", 0)) || authorizedReceipt == null || !authorizedReceipt.equals(receiptId)
                    || runId == null || !runKey(authorizedReceipt, runId).equals(row.getString("_id"))) { return result(Status.CONFLICT); }
        } catch (RuntimeException malformedIdentity) { return result(Status.CONFLICT); }
        if (!Set.of("PENDING", "PUBLISHING", "PUBLISHED", "RETRY_EXHAUSTED").contains(state)) { return result(Status.CONFLICT); }
        if (expectedCommitment == null || !expectedCommitment.equals(row.getString("enrichedCommitment"))) {
            return result(Status.CONFLICT);
        }
        if (!(row.get("expiresAt") instanceof Date expires) || !(row.get("createdAt") instanceof Date created)) {
            return result(Status.CONFLICT);
        }
        if (!expires.toInstant().isAfter(clock.instant()) || created.toInstant().isAfter(clock.instant())) { return result(Status.UNAVAILABLE); }
        SourceLineage current = currentLineage.apply(authorizedReceipt, row.getString("enrichedCommitment"));
        if (current.state() != SourceLineage.State.VERIFIED) { return authorizationFailure(current); }
        var event = new JacksonKafkaDeserializer<>(TransactionScoredEvent.class).deserialize("private-scored-outbox", cipher.decrypt(row));
        if (!event.eventId().equals(row.getString("eventId")) || !event.createdAt().toString().equals(row.getString("eventCreatedAt"))
                || !SourceScoredOccurrence.fingerprint(event).equals(row.getString("fingerprint"))) { return result(Status.CONFLICT); }
        return new Result(Status.valueOf(row.getString("state")), row.getString("_id"), event);
    }
    private static Result authorizationFailure(SourceLineage source) {
        return result(switch (source.state()) {
            case CONFLICT -> Status.CONFLICT;
            case UNAVAILABLE -> Status.UNAVAILABLE;
            case UNVERIFIED, REVOKED, ORDER_PENDING -> Status.UNVERIFIED;
            case VERIFIED -> throw new IllegalArgumentException("SOURCE_OCCURRENCE_AUTHORIZATION_STATE_INVALID");
        });
    }
    private static boolean sameInput(TransactionEnrichedEvent a, TransactionScoredEvent b) {
        return b != null && Objects.equals(a.transactionId(), b.transactionId()) && Objects.equals(a.correlationId(), b.correlationId())
                && Objects.equals(a.customerId(), b.customerId()) && Objects.equals(a.accountId(), b.accountId())
                && Objects.equals(a.transactionTimestamp(), b.transactionTimestamp()) && Objects.equals(a.transactionAmount(), b.transactionAmount())
                && Objects.equals(a.merchantInfo(), b.merchantInfo()) && Objects.equals(a.deviceInfo(), b.deviceInfo())
                && Objects.equals(a.locationInfo(), b.locationInfo()) && Objects.equals(a.customerContext(), b.customerContext())
                && Objects.equals(a.featureSnapshot(), b.featureSnapshot());
    }
    private Result transaction(Function<ClientSession, Result> operation) {
        return transactionValue(operation, result(Status.UNAVAILABLE));
    }
    private <T> T transactionValue(Function<ClientSession, T> operation, T unavailableResult) {
        for (int attempt = 0; attempt < 3; attempt++) {
            try (ClientSession session = client.startSession()) {
                session.startTransaction(TX);
                try {
                    T result = operation.apply(session);
                    for (int commit = 0; ; commit++) {
                        try { session.commitTransaction(); return result; }
                        catch (MongoException failure) {
                            if (!failure.hasErrorLabel(MongoException.UNKNOWN_TRANSACTION_COMMIT_RESULT_LABEL) || commit == 2) { throw failure; }
                        }
                    }
                } catch (RuntimeException failure) {
                    if (failure instanceof MongoException mongo && mongo.hasErrorLabel(MongoException.UNKNOWN_TRANSACTION_COMMIT_RESULT_LABEL)) {
                        return unavailableResult;
                    }
                    try { if (session.hasActiveTransaction()) { session.abortTransaction(); } } catch (RuntimeException ignored) { }
                    if (failure instanceof MongoException mongo && (mongo.getCode() == 11000
                            || mongo.hasErrorLabel(MongoException.TRANSIENT_TRANSACTION_ERROR_LABEL)) && attempt < 2) { continue; }
                    return unavailableResult;
                }
            } catch (RuntimeException unavailable) { return unavailableResult; }
        }
        return unavailableResult;
    }
    private static String runKey(String receipt, String run) { SourceScope.requireReference(run); return SourceReceiptIdentity.digest("source-scored-run/v1", receipt, run); }
    private static Result result(Status state) { return new Result(state, null, null); }
    private static Lookup absent() { return new Lookup(SourceLineage.State.UNAVAILABLE, null); }
    private static boolean matchesOccurrence(Document row, SourceLineage authorization,
                                             SourceOccurrenceAccess.Reference occurrence) {
        return authorization.receiptId().equals(row.getString("receiptId"))
                && authorization.eventCommitment().equals(row.getString("enrichedCommitment"))
                && occurrence.eventId().equals(row.getString("eventId"))
                && occurrence.createdAt().toString().equals(row.getString("eventCreatedAt"))
                && occurrence.fingerprint().equals(row.getString("fingerprint"));
    }
    private static boolean assessmentMatchesRow(LaterRiskAssessment assessment, SourceLineage authorization, Document row) {
        String baselineCommitment = row.getString("baselineCommitment");
        return assessment.receiptId().equals(row.getString("receiptId"))
                && assessment.receiptId().equals(authorization.receiptId())
                && assessment.enrichedCommitment().equals(row.getString("enrichedCommitment"))
                && assessment.enrichedCommitment().equals(authorization.eventCommitment())
                && assessment.sourceScopeCommitment().equals(SourceReceiptIdentity.identity(authorization.source()))
                && INITIAL_RUN.equals(assessment.runId()) && INITIAL_RUN.equals(row.getString("runId"))
                && assessment.scoredEventId().equals(row.getString("eventId"))
                && assessment.scoredCreatedAt().toString().equals(row.getString("eventCreatedAt"))
                && assessment.scoredFingerprint().equals(row.getString("fingerprint"))
                && assessment.postPublicationHandoffDigest().equals(row.getString("postPublicationRequestDigest"))
                && assessment.baselineAvailable() == (baselineCommitment != null)
                && Objects.equals(assessment.baselineCommitment(), baselineCommitment);
    }
    private static void bounded(int limit) { if (limit < 1 || limit > 100) { throw new IllegalArgumentException("SOURCE_OCCURRENCE_LIMIT_INVALID"); } }
    private static IllegalStateException invalid() { return new IllegalStateException("SOURCE_OCCURRENCE_WRITE_UNRESOLVED"); }
}
