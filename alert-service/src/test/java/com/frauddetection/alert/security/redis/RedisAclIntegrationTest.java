package com.frauddetection.alert.security.redis;

import com.frauddetection.common.testsupport.container.RedisTestSupport;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.connection.RedisPassword;
import org.springframework.data.redis.connection.RedisStandaloneConfiguration;
import org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory;
import org.springframework.data.redis.core.RedisCallback;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.containers.BindMode;
import org.testcontainers.utility.DockerImageName;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.charset.StandardCharsets;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@Testcontainers
class RedisAclIntegrationTest {

    private static final String FEATURE_KEY = "feature:acl-regression:feature-value";
    private static final String PROMOTION_KEY = "model-promotion:api-rate:v1:acl-regression";
    private static final String AUDIT_KEY = "audit:coverage:rate:acl-regression";
    private static final DefaultRedisScript<Long> SET_SCRIPT = new DefaultRedisScript<>(
            "return redis.call('SET', KEYS[1], ARGV[1]) and 1", Long.class);
    private static final DefaultRedisScript<Long> GLOBAL_DELETE_SCRIPT = new DefaultRedisScript<>(
            "redis.call('FLUSHALL'); return 1", Long.class);

    @org.testcontainers.junit.jupiter.Container
    static final GenericContainer<?> REDIS = RedisTestSupport.newContainer();

    private static StringRedisTemplate feature;
    private static StringRedisTemplate alert;
    private static StringRedisTemplate admin;
    private static LettuceConnectionFactory featureConnections;
    private static LettuceConnectionFactory alertConnections;
    private static LettuceConnectionFactory adminConnections;

    @BeforeAll
    static void connectClients() {
        feature = RedisTestSupport.newFeatureTemplate(REDIS);
        alert = RedisTestSupport.newAlertTemplate(REDIS);
        admin = RedisTestSupport.newAdminTemplate(REDIS);
        featureConnections = (LettuceConnectionFactory) feature.getConnectionFactory();
        alertConnections = (LettuceConnectionFactory) alert.getConnectionFactory();
        adminConnections = (LettuceConnectionFactory) admin.getConnectionFactory();
    }

    @AfterAll
    static void closeClients() {
        featureConnections.destroy();
        alertConnections.destroy();
        adminConnections.destroy();
    }

    @BeforeEach
    void clearTestDatabase() {
        RedisTestSupport.flushDb(REDIS);
    }

    @Test
    void rejectsDisabledDefaultAndInvalidApplicationCredentials() {
        LettuceConnectionFactory anonymous = connectionFactory(null, null);
        LettuceConnectionFactory invalid = connectionFactory(
                RedisTestSupport.FEATURE_USERNAME, "invalid-password-that-is-not-configured");
        try {
            StringRedisTemplate anonymousClient = new StringRedisTemplate(anonymous);
            StringRedisTemplate invalidClient = new StringRedisTemplate(invalid);
            anonymousClient.afterPropertiesSet();
            invalidClient.afterPropertiesSet();
            assertThatThrownBy(() -> anonymousClient.opsForValue().get(FEATURE_KEY))
                    .isInstanceOf(RuntimeException.class);
            assertThatThrownBy(() -> invalidClient.opsForValue().get(FEATURE_KEY))
                    .isInstanceOf(RuntimeException.class);
        } finally {
            anonymous.destroy();
            invalid.destroy();
        }
    }

    @Test
    void isolatesFeatureAlertAndAuditNamespacesInBothDirections() {
        String member = "original";
        assertThat(feature.opsForZSet().add(FEATURE_KEY, member, 1)).isTrue();
        assertThat(alert.opsForZSet().add(PROMOTION_KEY, member, 2)).isTrue();
        assertThat(alert.opsForZSet().add(AUDIT_KEY, member, 3)).isTrue();

        assertDenied(() -> feature.opsForZSet().score(PROMOTION_KEY, member));
        assertDenied(() -> feature.opsForZSet().add(PROMOTION_KEY, member, 9));
        assertDenied(() -> feature.opsForZSet().score(AUDIT_KEY, member));
        assertDenied(() -> feature.opsForZSet().add(AUDIT_KEY, member, 9));
        assertDenied(() -> alert.opsForZSet().score(FEATURE_KEY, member));
        assertDenied(() -> alert.opsForZSet().add(FEATURE_KEY, member, 9));
        assertDenied(() -> admin.opsForZSet().add(PROMOTION_KEY, member, 9));

        assertThat(feature.opsForZSet().score(FEATURE_KEY, member)).isEqualTo(1d);
        assertThat(alert.opsForZSet().score(PROMOTION_KEY, member)).isEqualTo(2d);
        assertThat(alert.opsForZSet().score(AUDIT_KEY, member)).isEqualTo(3d);
    }

    @Test
    void restrictsGlobalAdminEnumerationAndDestructiveCommands() {
        for (StringRedisTemplate client : List.of(feature, alert)) {
            assertDenied(() -> execute(client, "FLUSHALL"));
            assertDenied(() -> execute(client, "FLUSHDB"));
            assertDenied(() -> execute(client, "CONFIG", "GET", "*"));
            assertDenied(() -> execute(client, "ACL", "LIST"));
            assertDenied(() -> execute(client, "INFO"));
            assertDenied(() -> execute(client, "KEYS", "*"));
            assertDenied(() -> execute(client, "SCAN", "0"));
        }

        admin.opsForValue().set(FEATURE_KEY, "survives-denied-commands");
        assertThat(admin.opsForValue().get(FEATURE_KEY)).isEqualTo("survives-denied-commands");
    }

    @Test
    void scriptsRunWithCallerPermissionsAndReconnectRetainsTheNarrowPolicy() {
        assertThat(feature.execute(SET_SCRIPT, List.of(FEATURE_KEY), "feature-script-value")).isEqualTo(1L);
        assertDenied(() -> feature.execute(SET_SCRIPT, List.of(PROMOTION_KEY), "cross-namespace-script"));
        assertDenied(() -> feature.execute(GLOBAL_DELETE_SCRIPT, List.of()));
        assertThat(admin.opsForValue().get(PROMOTION_KEY)).isNull();
        assertThat(admin.opsForValue().get(FEATURE_KEY)).isEqualTo("feature-script-value");

        featureConnections.destroy();
        featureConnections = RedisTestSupport.newConnectionFactory(REDIS,
                RedisTestSupport.featureUsername(), RedisTestSupport.featurePassword());
        feature = new StringRedisTemplate(featureConnections);
        feature.afterPropertiesSet();
        assertThat(feature.opsForValue().get(FEATURE_KEY)).isEqualTo("feature-script-value");
        assertThat(feature.execute(SET_SCRIPT, List.of("feature:acl-regression:after-reconnect"), "ok")).isEqualTo(1L);
    }

    @Test
    void productionEntrypointIgnoresTestAdminEnvironmentAndRunsRedisAsItsImageUser() throws Exception {
        GenericContainer<?> runtime = RedisTestSupport.newRuntimeContainerWithTestAdminEnvironment();
        runtime.start();
        try {
            Container.ExecResult identity = runtime.execInContainer("sh", "-c",
                    "redis_uid=$(id -u redis); redis_gid=$(id -g redis); " +
                            "set -- $(awk '/^Uid:/ {uid=$2} /^Gid:/ {gid=$2} END {print uid, gid}' /proc/1/status); " +
                            "test \"$1\" = \"$redis_uid\" && test \"$2\" = \"$redis_gid\" && test \"$1\" -ne 0");
            assertThat(identity.getExitCode()).as(identity.getStderr()).isZero();

            Container.ExecResult aclPermissions = runtime.execInContainer("sh", "-c",
                    "set -- /tmp/redis-acl.*/users.acl; " +
                            "test \"$#\" -eq 1 && test -f \"$1\" && " +
                            "test \"$(stat -c '%U:%G:%a' \"$1\")\" = redis:redis:400 && " +
                            "test \"$(stat -c '%U:%G:%a' \"$(dirname \"$1\")\")\" = redis:redis:700");
            assertThat(aclPermissions.getExitCode()).as(aclPermissions.getStderr()).isZero();

            LettuceConnectionFactory testAdminConnection = RedisTestSupport.newConnectionFactory(
                    runtime, RedisTestSupport.testAdminUsername(), RedisTestSupport.testAdminPassword());
            try {
                StringRedisTemplate testAdminClient = new StringRedisTemplate(testAdminConnection);
                testAdminClient.afterPropertiesSet();
                assertThatThrownBy(() -> testAdminClient.opsForValue().get("feature:runtime-admin-check"))
                        .isInstanceOf(RuntimeException.class);
            } finally {
                testAdminConnection.destroy();
            }
        } finally {
            runtime.stop();
        }
    }

    @Test
    void applicationDataAndTtlSurviveRecreationWithAclOnTheSameSyntheticDataDirectory() throws Exception {
        Path dataDirectory = Files.createTempDirectory("fdp157-redis-upgrade-");
        boolean unixAttributesSupported = Files.getFileStore(dataDirectory).supportsFileAttributeView("unix");
        DirectoryOwner dataDirectoryOwner = directoryOwner(dataDirectory);
        assertThat(dataDirectoryOwner != null)
                .as("Unix ownership should be captured whenever the filesystem supports Unix attributes")
                .isEqualTo(unixAttributesSupported);
        if (dataDirectoryOwner == null) {
            System.out.printf("Redis test directory owner capture: Unix attributes unsupported on this filesystem.%n");
        } else {
            System.out.printf("Redis test directory original owner: uid=%d gid=%d mode=%s%n",
                    dataDirectoryOwner.uid(), dataDirectoryOwner.gid(), Integer.toOctalString(dataDirectoryOwner.mode()));
        }
        GenericContainer<?> legacy = new GenericContainer<>(DockerImageName.parse(RedisTestSupport.IMAGE))
                .withExposedPorts(6379)
                .withFileSystemBind(dataDirectory.toString(), "/data", BindMode.READ_WRITE)
                .withCreateContainerCmdModifier(command -> {
                    command.withUser("0");
                    command.withEntrypoint("/bin/sh");
                })
                .withCommand("-c", "chown redis:redis /data && exec /usr/local/bin/docker-entrypoint.sh redis-server --dir /data --dbfilename dump.rdb");
        GenericContainer<?> runtime = null;
        LettuceConnectionFactory runtimeConnections = null;
        Throwable primaryFailure = null;
        try {
            legacy.start();
            Container.ExecResult write = legacy.execInContainer("redis-cli", "SET", "feature:persisted:upgrade", "retained-value", "EX", "3600");
            assertThat(write.getExitCode()).as(write.getStderr()).isZero();
            Container.ExecResult save = legacy.execInContainer("redis-cli", "SAVE");
            assertThat(save.getExitCode()).as(save.getStderr()).isZero();
            legacy.stop();

            runtime = RedisTestSupport.newRuntimeContainerWithTestAdminEnvironment()
                    .withFileSystemBind(dataDirectory.toString(), "/data", BindMode.READ_WRITE);
            runtime.start();
            Container.ExecResult dataPermissions = runtime.execInContainer("sh", "-c",
                    "test -w /data && test \"$(stat -c '%U:%G' /data)\" = redis:redis");
            assertThat(dataPermissions.getExitCode()).as(dataPermissions.getStderr()).isZero();
            runtimeConnections = RedisTestSupport.newConnectionFactory(runtime,
                    RedisTestSupport.featureUsername(), RedisTestSupport.featurePassword());
            StringRedisTemplate runtimeClient = new StringRedisTemplate(runtimeConnections);
            runtimeClient.afterPropertiesSet();
            assertThat(runtimeClient.opsForValue().get("feature:persisted:upgrade")).isEqualTo("retained-value");
            Long remainingTtl = runtimeClient.getExpire("feature:persisted:upgrade", TimeUnit.MILLISECONDS);
            assertThat(remainingTtl).isPositive().isLessThanOrEqualTo(TimeUnit.HOURS.toMillis(1));
            runtimeConnections.destroy();
            runtimeConnections = null;
            runtime.stop();

            runtime = RedisTestSupport.newRuntimeContainerWithTestAdminEnvironment()
                    .withFileSystemBind(dataDirectory.toString(), "/data", BindMode.READ_WRITE);
            runtime.start();
            runtimeConnections = RedisTestSupport.newConnectionFactory(runtime,
                    RedisTestSupport.featureUsername(), RedisTestSupport.featurePassword());
            StringRedisTemplate restartedClient = new StringRedisTemplate(runtimeConnections);
            restartedClient.afterPropertiesSet();
            assertThat(restartedClient.opsForValue().get("feature:persisted:upgrade")).isEqualTo("retained-value");
            Long restartedTtl = restartedClient.getExpire("feature:persisted:upgrade", TimeUnit.MILLISECONDS);
            assertThat(restartedTtl).isPositive().isLessThanOrEqualTo(TimeUnit.HOURS.toMillis(1));
        } catch (Exception | Error failure) {
            primaryFailure = failure;
            throw failure;
        } finally {
            Throwable cleanupFailure = null;
            if (runtimeConnections != null) {
                cleanupFailure = cleanupStep(cleanupFailure, runtimeConnections::destroy);
            }
            if (runtime != null && runtime.isRunning()) {
                cleanupFailure = cleanupStep(cleanupFailure, runtime::stop);
            }
            if (legacy.isRunning()) {
                cleanupFailure = cleanupStep(cleanupFailure, legacy::stop);
            }
            cleanupFailure = cleanupStep(cleanupFailure,
                    () -> deleteSyntheticDataDirectory(dataDirectory, dataDirectoryOwner));
            if (cleanupFailure != null) {
                if (primaryFailure != null) {
                    primaryFailure.addSuppressed(cleanupFailure);
                } else {
                    rethrowCleanupFailure(cleanupFailure);
                }
            }
        }
    }

    static DirectoryOwner directoryOwner(Path directory) throws IOException {
        if (!Files.getFileStore(directory).supportsFileAttributeView("unix")) {
            return null;
        }
        Map<String, Object> attributes = Files.readAttributes(directory, "unix:uid,gid,mode",
                LinkOption.NOFOLLOW_LINKS);
        return new DirectoryOwner(((Number) attributes.get("uid")).intValue(),
                ((Number) attributes.get("gid")).intValue(),
                ((Number) attributes.get("mode")).intValue() & 0777);
    }

    private static void deleteSyntheticDataDirectory(Path directory, DirectoryOwner owner) throws Exception {
        if (!Files.exists(directory, LinkOption.NOFOLLOW_LINKS)) {
            return;
        }
        if (Files.isSymbolicLink(directory) || !Files.isDirectory(directory, LinkOption.NOFOLLOW_LINKS)) {
            throw new IOException("Refusing to clean a non-directory or symbolic-link Redis test path: " + directory);
        }

        Throwable cleanupFailure = null;
        if (owner != null) {
            DirectoryOwner beforeRestore = directoryOwner(directory);
            assertThat(beforeRestore)
                    .as("ownership should remain readable before restoration")
                    .isNotNull();
            System.out.printf("Redis test directory before restore: uid=%d gid=%d mode=%s; restoration=executing%n",
                    beforeRestore.uid(), beforeRestore.gid(), Integer.toOctalString(beforeRestore.mode()));
            cleanupFailure = cleanupStep(cleanupFailure, () -> restoreDirectoryOwnership(directory, owner));
            cleanupFailure = cleanupStep(cleanupFailure, () -> verifyHostDirectoryOwnership(directory, owner));
        } else {
            System.out.println("Redis test directory cleanup: restoration=unsupported-filesystem");
        }
        cleanupFailure = cleanupStep(cleanupFailure, () -> {
            try (Stream<Path> paths = Files.walk(directory)) {
                for (Path path : paths.sorted(Comparator.reverseOrder()).toList()) {
                    Files.delete(path);
                }
            }
        });
        cleanupFailure = cleanupStep(cleanupFailure, () -> assertThat(Files.exists(directory, LinkOption.NOFOLLOW_LINKS))
                .as("synthetic Redis data directory should be removed")
                .isFalse());
        if (cleanupFailure != null) {
            rethrowCleanupFailure(cleanupFailure);
        }
        System.out.println("Redis test directory cleanup: removed=true");
    }

    private static void restoreDirectoryOwnership(Path directory, DirectoryOwner owner) throws Exception {
        GenericContainer<?> ownerRestorer = new GenericContainer<>(DockerImageName.parse(RedisTestSupport.IMAGE))
                .withFileSystemBind(directory.toString(), "/data", BindMode.READ_WRITE)
                .withCreateContainerCmdModifier(command -> {
                    command.withUser("0");
                    command.withEntrypoint("/bin/sh");
                })
                .withCommand("-c", "sleep 300");
        Throwable primaryFailure = null;
        try {
            ownerRestorer.start();

            Container.ExecResult restore = ownerRestorer.execInContainer(
                    "chown", "-R", owner.uid() + ":" + owner.gid(), "/data");
            System.out.printf("Redis test directory chown exit code: %d%n", restore.getExitCode());
            assertCommandSucceeded("restore Redis test directory ownership", restore);

            Container.ExecResult currentPermissions = ownerRestorer.execInContainer("stat", "-c", "%a", "/data");
            assertCommandSucceeded("read Redis test directory permissions", currentPermissions);
            if (!Integer.toOctalString(owner.mode()).equals(currentPermissions.getStdout().trim())) {
                Container.ExecResult restorePermissions = ownerRestorer.execInContainer(
                        "chmod", Integer.toOctalString(owner.mode()), "/data");
                assertCommandSucceeded("restore original Redis test directory permissions", restorePermissions);
            }

            Container.ExecResult ownership = ownerRestorer.execInContainer("stat", "-c", "%u:%g:%a", "/data");
            assertCommandSucceeded("verify restored Redis test directory ownership", ownership);
            assertThat(ownership.getStdout().trim())
                    .as("restored synthetic directory UID, GID and permissions")
                    .isEqualTo(owner.uid() + ":" + owner.gid() + ":" + Integer.toOctalString(owner.mode()));
            System.out.printf("Redis test directory after restore: uid=%d gid=%d mode=%s%n",
                    owner.uid(), owner.gid(), Integer.toOctalString(owner.mode()));

            Container.ExecResult treeOwnership = ownerRestorer.execInContainer("sh", "-c",
                    "find /data -exec stat -c '%u:%g' {} \\;");
            assertCommandSucceeded("verify restored ownership throughout Redis test directory", treeOwnership);
            List<String> observedOwners = treeOwnership.getStdout().lines()
                    .filter(line -> !line.isBlank())
                    .map(String::trim)
                    .toList();
            assertThat(observedOwners)
                    .as("every path in the synthetic Redis directory should have the original owner")
                    .isNotEmpty()
                    .allMatch((String observed) -> observed.equals(owner.uid() + ":" + owner.gid()));

            Container.ExecResult traversal = ownerRestorer.execInContainer("sh", "-c",
                    "test -r /data && test -w /data && test -x /data");
            assertCommandSucceeded("verify Redis test directory traversal and access", traversal);
        } catch (Exception | Error failure) {
            primaryFailure = failure;
            throw failure;
        } finally {
            if (ownerRestorer.isRunning()) {
                try {
                    ownerRestorer.stop();
                } catch (Exception | Error stopFailure) {
                    if (primaryFailure != null) {
                        primaryFailure.addSuppressed(stopFailure);
                    } else {
                        throw stopFailure;
                    }
                }
            }
        }
    }

    static void verifyHostDirectoryOwnership(Path directory, DirectoryOwner expected) throws IOException {
        DirectoryOwner actual = directoryOwner(directory);
        assertThat(actual)
                .as("restored host directory UID, GID and mode")
                .isNotNull()
                .isEqualTo(expected);
        assertThat(Files.isReadable(directory)).isTrue();
        assertThat(Files.isWritable(directory)).isTrue();
        assertThat(Files.isExecutable(directory)).isTrue();
        System.out.printf("Redis test directory host verification: uid=%d gid=%d mode=%s passed=true%n",
                actual.uid(), actual.gid(), Integer.toOctalString(actual.mode()));
    }

    private static void assertCommandSucceeded(String operation, Container.ExecResult result) {
        assertThat(result.getExitCode())
                .as("%s; stdout=%s; stderr=%s", operation, result.getStdout(), result.getStderr())
                .isZero();
    }

    private static Throwable cleanupStep(Throwable previousFailure, CleanupAction action) {
        try {
            action.run();
        } catch (Exception | Error failure) {
            if (previousFailure == null) {
                return failure;
            }
            previousFailure.addSuppressed(failure);
        }
        return previousFailure;
    }

    private static void rethrowCleanupFailure(Throwable failure) throws Exception {
        if (failure instanceof Exception exception) {
            throw exception;
        }
        if (failure instanceof Error error) {
            throw error;
        }
        throw new IllegalStateException("Redis test cleanup failed", failure);
    }

    @FunctionalInterface
    private interface CleanupAction {
        void run() throws Exception;
    }

    record DirectoryOwner(int uid, int gid, int mode) {
    }

    private static LettuceConnectionFactory connectionFactory(String username, String password) {
        RedisStandaloneConfiguration configuration = new RedisStandaloneConfiguration(REDIS.getHost(), REDIS.getMappedPort(6379));
        if (username != null) {
            configuration.setUsername(username);
        }
        if (password != null) {
            configuration.setPassword(RedisPassword.of(password));
        }
        LettuceConnectionFactory connectionFactory = new LettuceConnectionFactory(configuration);
        connectionFactory.afterPropertiesSet();
        connectionFactory.start();
        return connectionFactory;
    }

    private static Object execute(StringRedisTemplate template, String command, String... arguments) {
        return template.execute((RedisCallback<Object>) connection -> connection.execute(command,
                java.util.Arrays.stream(arguments)
                        .map(argument -> argument.getBytes(StandardCharsets.UTF_8))
                        .toArray(byte[][]::new)));
    }

    private static void assertDenied(Runnable operation) {
        assertThatThrownBy(operation::run).isInstanceOf(RuntimeException.class);
    }
}
