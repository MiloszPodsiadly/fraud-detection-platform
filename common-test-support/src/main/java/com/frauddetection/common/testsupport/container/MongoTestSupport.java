package com.frauddetection.common.testsupport.container;

import com.github.dockerjava.api.model.ExposedPort;
import com.mongodb.MongoCommandException;
import com.mongodb.MongoException;
import com.mongodb.MongoSecurityException;
import com.mongodb.MongoSocketException;
import com.mongodb.MongoTimeoutException;
import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoDatabase;
import org.bson.Document;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.MongoDBContainer;
import org.testcontainers.utility.DockerImageName;

import java.time.Duration;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/** Shared, immutable MongoDB image and deterministic MongoDB test-container setup. */
public final class MongoTestSupport {

    public static final String MONGODB_IMAGE_REFERENCE =
            "mongodb/mongodb-community-server:7.0.48-ubi9-slim@sha256:acce56e98bccad59c2a01570a6736965b7f8a5e2cb8531bc18246c005ea74417";

    private static final DockerImageName MONGODB_IMAGE = DockerImageName.parse(MONGODB_IMAGE_REFERENCE)
            .asCompatibleSubstituteFor("mongo");
    private static final Pattern SAFE_REPLICA_SET_NAME = Pattern.compile("[A-Za-z0-9_-]{1,64}");
    private static final Pattern SAFE_USERNAME = Pattern.compile("[A-Za-z0-9_-]{1,64}");
    private static final Pattern SAFE_PASSWORD = Pattern.compile("[A-Za-z0-9._~-]{16,128}");
    private static final Pattern SAFE_DATABASE_NAME = Pattern.compile("[a-z][a-z0-9_]{0,63}");
    private static final Duration RESTART_READINESS_BUDGET = Duration.ofSeconds(60);
    private static final Duration RESTART_READINESS_PROBE_BUDGET = Duration.ofSeconds(1);
    private static final Duration RESTART_READINESS_POLL_INTERVAL = Duration.ofMillis(100);
    private static final Set<Integer> TRANSIENT_REPLICA_SET_CODES = Set.of(91, 94, 189, 10107, 11600, 11602, 13435, 13436);

    private MongoTestSupport() {
    }

    public static DockerImageName dockerImageName() {
        return MONGODB_IMAGE;
    }

    public static MongoDBContainer newMongoDBContainer() {
        return new MongoDBContainer(MONGODB_IMAGE);
    }

    /**
     * Waits for the existing restarted MongoDB container to elect its original replica-set primary and for
     * the application client's non-mutating database metadata request to succeed. The factory receives a
     * freshly inspected host and mapped port, so callers cannot accidentally reuse the pre-restart endpoint.
     * The returned client is the same authenticated or unauthenticated client that passed both probes.
     */
    public static MongoClient awaitReplicaSetReadyAfterRestart(GenericContainer<?> container,
            String originalContainerId, String expectedReplicaSetName, String databaseName,
            MongoClientFactory clientFactory) throws InterruptedException {
        Objects.requireNonNull(container, "container");
        Objects.requireNonNull(clientFactory, "clientFactory");
        requireMatch(SAFE_REPLICA_SET_NAME, expectedReplicaSetName, "replica set name");
        requireMatch(SAFE_DATABASE_NAME, databaseName, "database name");
        if (originalContainerId == null || originalContainerId.isBlank()) {
            throw new IllegalArgumentException("Original MongoDB container ID is required");
        }
        if (!originalContainerId.equals(container.getContainerId())) {
            throw new IllegalStateException("MongoDB container identity changed during restart");
        }
        long deadline = System.nanoTime() + RESTART_READINESS_BUDGET.toNanos();
        MongoClient client = null;
        MongoEndpoint endpoint = null;
        String lastObservedState = "original container has not reached State.Running";
        boolean ready = false;
        try {
            while (System.nanoTime() < deadline) {
                if (!originalContainerId.equals(container.getContainerId())) {
                    throw new IllegalStateException("MongoDB container identity changed during readiness polling");
                }
                if (!isOriginalContainerRunning(container, originalContainerId)) {
                    lastObservedState = "original container has not reached State.Running";
                    sleepBeforeNextProbe(deadline);
                    continue;
                }
                if (client == null) {
                    endpoint = currentEndpoint(container);
                    client = Objects.requireNonNull(clientFactory.create(endpoint.host(), endpoint.port()),
                            "MongoDB readiness client factory returned null");
                }

                long remainingMillis = Math.max(1,
                        TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime()));
                long probeTimeoutMillis = Math.min(RESTART_READINESS_PROBE_BUDGET.toMillis(), remainingMillis);
                try {
                    MongoDatabase admin = client.getDatabase("admin")
                            .withTimeout(probeTimeoutMillis, TimeUnit.MILLISECONDS);
                    Document hello = admin.runCommand(new Document("hello", 1));
                    if (!(hello.get("ok") instanceof Number ok) || ok.doubleValue() != 1.0d) {
                        throw new IllegalStateException("MongoDB hello did not report ok=1");
                    }
                    String actualReplicaSetName = hello.getString("setName");
                    if (actualReplicaSetName != null && !expectedReplicaSetName.equals(actualReplicaSetName)) {
                        throw new IllegalStateException("MongoDB replica set mismatch: expected "
                                + expectedReplicaSetName + " but received " + actualReplicaSetName);
                    }
                    boolean writablePrimary = Boolean.TRUE.equals(hello.getBoolean("isWritablePrimary"));
                    if (actualReplicaSetName == null && writablePrimary) {
                        throw new IllegalStateException("MongoDB endpoint is writable but is not a replica-set member");
                    }
                    if (!expectedReplicaSetName.equals(actualReplicaSetName) || !writablePrimary) {
                        lastObservedState = "hello.ok=1, setName=" + actualReplicaSetName
                                + ", isWritablePrimary=" + writablePrimary;
                    } else {
                        MongoDatabase applicationDatabase = client.getDatabase(databaseName)
                                .withTimeout(probeTimeoutMillis, TimeUnit.MILLISECONDS);
                        Document metadata = applicationDatabase.runCommand(new Document("listCollections", 1)
                                .append("cursor", new Document("batchSize", 1)));
                        if (!(metadata.get("ok") instanceof Number metadataOk) || metadataOk.doubleValue() != 1.0d) {
                            throw new IllegalStateException("MongoDB application metadata probe did not report ok=1");
                        }
                        ready = true;
                        return client;
                    }
                } catch (MongoException failure) {
                    if (!isTransientRestartFailure(failure)) {
                        throw readinessFailure("MongoDB post-restart readiness failed", failure);
                    }
                    lastObservedState = safeDiagnostic(failure);
                }

                long remainingNanos = deadline - System.nanoTime();
                if (remainingNanos > 0) {
                    long pollNanos = Math.min(RESTART_READINESS_POLL_INTERVAL.toNanos(), remainingNanos);
                    try {
                        TimeUnit.NANOSECONDS.sleep(pollNanos);
                    } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                        throw interrupted;
                    }
                }
            }
            String endpointDescription = endpoint == null ? "unavailable" : endpoint.host() + ":" + endpoint.port();
            throw new IllegalStateException("Timed out after " + RESTART_READINESS_BUDGET.toSeconds()
                    + " seconds waiting for MongoDB PRIMARY and application metadata at " + endpointDescription
                    + " for replica set " + expectedReplicaSetName
                    + "; last observed state: " + lastObservedState);
        } finally {
            if (!ready && client != null) {
                client.close();
            }
        }
    }

    @FunctionalInterface
    public interface MongoClientFactory {
        MongoClient create(String host, int mappedPort);
    }

    private static MongoEndpoint currentEndpoint(GenericContainer<?> container) {
        var inspected = container.getDockerClient().inspectContainerCmd(container.getContainerId()).exec();
        var bindings = inspected.getNetworkSettings().getPorts().getBindings().get(ExposedPort.tcp(27017));
        if (bindings == null || bindings.length == 0 || bindings[0].getHostPortSpec() == null) {
            throw new IllegalStateException("MongoDB container has no mapped TCP port 27017 after restart");
        }
        try {
            return new MongoEndpoint(container.getHost(), Integer.parseInt(bindings[0].getHostPortSpec()));
        } catch (NumberFormatException invalidPort) {
            throw new IllegalStateException("MongoDB container reported an invalid mapped TCP port after restart");
        }
    }

    private static boolean isOriginalContainerRunning(GenericContainer<?> container, String originalContainerId) {
        var inspected = container.getDockerClient().inspectContainerCmd(originalContainerId).exec();
        if (!originalContainerId.equals(inspected.getId())) {
            throw new IllegalStateException("Docker returned a different MongoDB container during readiness polling");
        }
        return inspected.getState() != null && Boolean.TRUE.equals(inspected.getState().getRunning());
    }

    private static void sleepBeforeNextProbe(long deadline) throws InterruptedException {
        long remainingNanos = deadline - System.nanoTime();
        if (remainingNanos > 0) {
            TimeUnit.NANOSECONDS.sleep(Math.min(RESTART_READINESS_POLL_INTERVAL.toNanos(), remainingNanos));
        }
    }

    private static boolean isTransientRestartFailure(MongoException failure) {
        if (failure instanceof MongoSecurityException) {
            return false;
        }
        return failure instanceof MongoSocketException || failure instanceof MongoTimeoutException
                || failure instanceof MongoCommandException command
                && TRANSIENT_REPLICA_SET_CODES.contains(command.getErrorCode());
    }

    private static IllegalStateException readinessFailure(String context, MongoException failure) {
        return new IllegalStateException(context + " (" + safeDiagnostic(failure) + ")");
    }

    private static String safeDiagnostic(MongoException failure) {
        String code = failure.getCode() < 0 ? "" : ", code=" + failure.getCode();
        return failure.getClass().getSimpleName() + code;
    }

    private record MongoEndpoint(String host, int port) {
    }

    /**
     * Creates a test-only authenticated MongoDB server. The official image entrypoint creates the
     * bootstrap administrator before starting the secured replica-set process.
     */
    public static GenericContainer<?> newAuthenticatedMongoContainer(String replicaSetName,
            String rootUsername, String rootPassword, boolean enableTestCommands) {
        requireMatch(SAFE_REPLICA_SET_NAME, replicaSetName, "replica set name");
        requireMatch(SAFE_USERNAME, rootUsername, "bootstrap username");
        requireMatch(SAFE_PASSWORD, rootPassword, "bootstrap password");

        String keyFile = "/tmp/mongodb-test-key";
        String command = "set -euo pipefail; umask 077; head -c 756 /dev/urandom | base64 > " + keyFile
                + "; chmod 0400 " + keyFile
                + "; exec /usr/local/bin/docker-entrypoint mongod --replSet " + replicaSetName
                + " --keyFile " + keyFile
                + (enableTestCommands ? " --setParameter enableTestCommands=1" : "");

        return new GenericContainer<>(MONGODB_IMAGE)
                .withExposedPorts(27017)
                .withEnv("MONGO_INITDB_ROOT_USERNAME", rootUsername)
                .withEnv("MONGO_INITDB_ROOT_PASSWORD", rootPassword)
                .withStartupTimeout(Duration.ofSeconds(60))
                .withCreateContainerCmdModifier(container -> container.withEntrypoint("/bin/bash"))
                .withCommand("-ec", command);
    }

    /** Starts and authenticates an ephemeral single-member replica set, safely handling repeats. */
    public static void startAuthenticatedReplicaSet(GenericContainer<?> container, String replicaSetName,
            String rootUsername, String rootPassword) throws Exception {
        Objects.requireNonNull(container, "container");
        requireMatch(SAFE_REPLICA_SET_NAME, replicaSetName, "replica set name");
        requireMatch(SAFE_USERNAME, rootUsername, "bootstrap username");
        requireMatch(SAFE_PASSWORD, rootPassword, "bootstrap password");

        String script = "const admin=db.getSiblingDB('admin');"
                + "const expected='" + replicaSetName + "';"
                + "let hello=admin.runCommand({hello:1});"
                + "if(!hello.ok) throw Error('hello failed');"
                + "if(hello.setName && hello.setName!==expected) throw Error('unexpected replica set');"
                + "if(!hello.setName){const result=admin.runCommand({replSetInitiate:{_id:expected,members:[{_id:0,host:'localhost:27017'}]}});"
                + "if(!result.ok && result.codeName!=='AlreadyInitialized') throw Error('replica set initiation failed: '+result.codeName);}"
                + "const deadline=Date.now()+30000;"
                + "while(Date.now()<deadline){hello=admin.runCommand({hello:1});"
                + "if(hello.ok && hello.setName===expected && hello.isWritablePrimary) break; sleep(100);}"
                + "if(!hello.ok || hello.setName!==expected || !hello.isWritablePrimary) throw Error('writable PRIMARY not ready');"
                + "const bootstrap=admin.getUser('" + rootUsername + "');"
                + "if(!bootstrap || !bootstrap.roles.some(role=>role.role==='root' && role.db==='admin'))"
                + " throw Error('bootstrap administrator role missing');";
        String firstUserScript = "const admin=db.getSiblingDB('admin');"
                + "const expected='" + replicaSetName + "';"
                + "let hello=admin.runCommand({hello:1});"
                + "if(!hello.ok) throw Error('hello failed');"
                + "if(hello.setName && hello.setName!==expected) throw Error('unexpected replica set');"
                + "if(!hello.setName){const result=admin.runCommand({replSetInitiate:{_id:expected,members:[{_id:0,host:'localhost:27017'}]}});"
                + "if(!result.ok && result.codeName!=='AlreadyInitialized') throw Error('replica set initiation failed: '+result.codeName);}"
                + "const deadline=Date.now()+30000;"
                + "while(Date.now()<deadline){hello=admin.runCommand({hello:1});"
                + "if(hello.ok && hello.setName===expected && hello.isWritablePrimary) break; sleep(100);}"
                + "if(!hello.ok || hello.setName!==expected || !hello.isWritablePrimary) throw Error('writable PRIMARY not ready');"
                + "admin.createUser({user:'" + rootUsername + "',pwd:'" + rootPassword
                + "',roles:[{role:'root',db:'admin'}]});";

        try {
            if (!container.isRunning()) {
                container.start();
            }
            String topologyScript = "const hello=db.adminCommand({hello:1});"
                    + "if(hello.setName && hello.setName!=='" + replicaSetName
                    + "') throw Error('unexpected replica set');";
            var topology = container.execInContainer("mongosh", "--quiet", "--host", "127.0.0.1",
                    "--eval", topologyScript);
            String topologyDiagnostics = topology.getStderr() + " " + topology.getStdout();
            if (topology.getExitCode() != 0 && topologyDiagnostics.contains("unexpected replica set")) {
                throw new IllegalStateException("MongoDB replica set does not match expected '" + replicaSetName + "'");
            }
            var result = executeAuthenticatedUntilReady(container, rootUsername, rootPassword, script);
            if (result.getExitCode() != 0) {
                // MongoDB's localhost exception only permits creating the first user while no users or roles exist.
                var localBootstrap = container.execInContainer("mongosh", "--quiet", "--host", "127.0.0.1",
                        "--eval", firstUserScript);
                if (localBootstrap.getExitCode() == 0) {
                    result = executeAuthenticated(container, rootUsername, rootPassword, script);
                } else {
                    String localDiagnostics = (localBootstrap.getStderr() + " " + localBootstrap.getStdout())
                            .replace(rootPassword, "[redacted]");
                    throw new IllegalStateException("MongoDB localhost first-user bootstrap failed: "
                            + localDiagnostics.trim());
                }
            }
            if (result.getExitCode() != 0) {
                String logs;
                try {
                    logs = container.getLogs();
                } catch (RuntimeException logFailure) {
                    logs = "MongoDB container logs unavailable";
                }
                if (logs.length() > 6000) {
                    logs = logs.substring(logs.length() - 6000);
                }
                String diagnostics = (result.getStderr() + " " + result.getStdout() + " " + logs)
                        .replace(rootPassword, "[redacted]");
                throw new IllegalStateException("Authenticated MongoDB test replica-set bootstrap failed: "
                        + diagnostics.trim() + " Startup configuration: " + startupConfiguration(container, rootUsername));
            }
        } catch (Exception failure) {
            try {
                container.stop();
            } catch (RuntimeException cleanupFailure) {
                failure.addSuppressed(cleanupFailure);
            }
            if (failure instanceof InterruptedException) {
                Thread.currentThread().interrupt();
            }
            throw failure;
        }
    }

    private static org.testcontainers.containers.Container.ExecResult executeAuthenticated(
            GenericContainer<?> container, String rootUsername, String rootPassword, String script) throws Exception {
        return container.execInContainer("mongosh", "--quiet", "--host", "127.0.0.1",
                "--username", rootUsername, "--password", rootPassword,
                "--authenticationDatabase", "admin", "--eval", script);
    }

    private static org.testcontainers.containers.Container.ExecResult executeAuthenticatedUntilReady(
            GenericContainer<?> container, String rootUsername, String rootPassword, String script) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(30).toNanos();
        org.testcontainers.containers.Container.ExecResult result;
        do {
            result = executeAuthenticated(container, rootUsername, rootPassword, script);
            if (result.getExitCode() == 0) {
                return result;
            }
            Thread.sleep(200);
        } while (System.nanoTime() < deadline);
        return result;
    }

    private static void requireMatch(Pattern pattern, String value, String label) {
        if (value == null || !pattern.matcher(value).matches()) {
            throw new IllegalArgumentException("Unsafe MongoDB test " + label);
        }
    }

    private static String startupConfiguration(GenericContainer<?> container, String rootUsername) {
        try {
            var config = container.getContainerInfo().getConfig();
            boolean rootUsernameConfigured = java.util.Arrays.stream(config.getEnv())
                    .anyMatch(value -> value.equals("MONGO_INITDB_ROOT_USERNAME=" + rootUsername));
            return "entrypoint=" + java.util.Arrays.toString(config.getEntrypoint())
                    + ", command=" + java.util.Arrays.toString(config.getCmd())
                    + ", bootstrap username configured=" + rootUsernameConfigured;
        } catch (RuntimeException inspectionFailure) {
            return "container configuration unavailable";
        }
    }
}
