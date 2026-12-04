package com.frauddetection.common.testsupport.container;

import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import org.bson.Document;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.utility.DockerImageName;

import java.time.Duration;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class MongoTestSupportIntegrationTest {

    private static final String ROOT_USER = "test_root";
    private static final String ROOT_PASSWORD = "ephemeral-root-password-0123456789";

    @Test
    void pinnedImageDeclaresTheMongoCompatibilityRequiredByTestcontainers() {
        DockerImageName image = MongoTestSupport.dockerImageName();

        assertThat(image.asCanonicalNameString()).isEqualTo(MongoTestSupport.MONGODB_IMAGE_REFERENCE);
        assertThat(image.isCompatibleWith(DockerImageName.parse("mongo"))).isTrue();
        assertThatCode(MongoTestSupport::newMongoDBContainer).doesNotThrowAnyException();
    }

    @Test
    @Timeout(value = 3, unit = TimeUnit.MINUTES)
    void freshAuthenticatedReplicaSetBecomesPrimaryAndRepeatedBootstrapPreservesData() throws Exception {
        GenericContainer<?> mongo = MongoTestSupport.newAuthenticatedMongoContainer(
                "support-rs", ROOT_USER, ROOT_PASSWORD, false);
        try {
            MongoTestSupport.startAuthenticatedReplicaSet(mongo, "support-rs", ROOT_USER, ROOT_PASSWORD);
            String startupLogs = mongo.getLogs();
            int initComplete = startupLogs.indexOf("MongoDB init process complete; ready for start up.");
            int firstMongodReady = startupLogs.indexOf("\"msg\":\"mongod startup complete\"");
            int finalMongodReady = startupLogs.lastIndexOf("\"msg\":\"mongod startup complete\"");
            assertThat(initComplete).isGreaterThanOrEqualTo(0);
            assertThat(firstMongodReady).isGreaterThanOrEqualTo(0).isLessThan(initComplete);
            assertThat(finalMongodReady).isGreaterThan(initComplete);
            runRootCommand(mongo, "db.getSiblingDB('fraud_alerts').getCollection('bootstrap_probe')"
                    + ".insertOne({_id:'preserved',value:1});");

            MongoTestSupport.startAuthenticatedReplicaSet(mongo, "support-rs", ROOT_USER, ROOT_PASSWORD);

            runRootCommand(mongo, "const admin=db.getSiblingDB('admin');"
                    + "const hello=admin.runCommand({hello:1});"
                    + "if(hello.setName!=='support-rs' || !hello.isWritablePrimary) throw Error('not writable PRIMARY');"
                    + "if(db.getSiblingDB('fraud_alerts').getCollection('bootstrap_probe').countDocuments({_id:'preserved'})!==1)"
                    + " throw Error('repeat bootstrap changed data');");
            var anonymous = mongo.execInContainer("mongosh", "--quiet", "--host", "127.0.0.1", "--eval",
                    "db.getSiblingDB('admin').runCommand({listDatabases:1})");
            assertThat(anonymous.getExitCode()).as("anonymous database enumeration must be denied").isNotZero();
        } finally {
            mongo.stop();
        }
    }

    @Test
    @Timeout(value = 3, unit = TimeUnit.MINUTES)
    void bootstrapStopsAContainerWhenItFindsAnUnexpectedExistingReplicaSet() throws Exception {
        GenericContainer<?> mongo = MongoTestSupport.newAuthenticatedMongoContainer(
                "wrong-rs", ROOT_USER, ROOT_PASSWORD, false);
        try {
            MongoTestSupport.startAuthenticatedReplicaSet(mongo, "wrong-rs", ROOT_USER, ROOT_PASSWORD);

            assertThatThrownBy(() -> MongoTestSupport.startAuthenticatedReplicaSet(
                    mongo, "expected-rs", ROOT_USER, ROOT_PASSWORD))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("MongoDB replica set does not match expected 'expected-rs'");
            assertThat(mongo.isRunning()).isFalse();
        } finally {
            if (mongo.isRunning()) {
                mongo.stop();
            }
        }
    }

    @Test
    @Timeout(value = 3, unit = TimeUnit.MINUTES)
    void stoppedMongoExecConflictCapturesSanitizedProcessDiagnosticsBeforeCleanup() throws Exception {
        GenericContainer<?> mongo = MongoTestSupport.newAuthenticatedMongoContainer(
                "support-rs", ROOT_USER, ROOT_PASSWORD, false);
        String containerId = null;
        try {
            MongoTestSupport.startAuthenticatedReplicaSet(mongo, "support-rs", ROOT_USER, ROOT_PASSWORD);
            containerId = mongo.getContainerId();
            mongo.execInContainer("mongosh", "--quiet", "--host", "127.0.0.1",
                    "--username", ROOT_USER, "--password", ROOT_PASSWORD,
                    "--authenticationDatabase", "admin", "--eval",
                    "db.getSiblingDB('admin').shutdownServer();");

            long deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos();
            while (inspectContainerRunning(mongo) && System.nanoTime() < deadline) {
                Thread.sleep(100);
            }
            assertThat(inspectContainerRunning(mongo)).isFalse();

            Exception primaryFailure = null;
            try {
                mongo.execInContainer("true");
            } catch (Exception failure) {
                primaryFailure = failure;
            }
            assertThat(primaryFailure).isNotNull();
            assertThat(primaryFailure.getClass().getName())
                    .isEqualTo("com.github.dockerjava.api.exception.ConflictException");

            MongoTestSupport.attachBootstrapFailureDiagnostics(
                    mongo, "test-fault-injection", primaryFailure, ROOT_USER, ROOT_PASSWORD);

            assertThat(primaryFailure.getSuppressed()).hasSize(1);
            String diagnostics = primaryFailure.getSuppressed()[0].getMessage();
            assertThat(diagnostics)
                    .contains("phase=test-fault-injection")
                    .contains("containerId=" + mongo.getContainerId())
                    .contains("failureType=docker-container-not-running-conflict")
                    .contains("status=exited")
                    .contains("exitCode=")
                    .contains("oomKilled=false")
                    .contains("startedAt=")
                    .contains("finishedAt=")
                    .doesNotContain(ROOT_USER, ROOT_PASSWORD);
        } finally {
            mongo.stop();
        }
        assertThat(containerId).isNotBlank();
        String removedContainerId = containerId;
        assertThatThrownBy(() -> mongo.getDockerClient().inspectContainerCmd(removedContainerId).exec())
                .hasMessageContaining("No such container");
    }

    @Test
    @Timeout(value = 3, unit = TimeUnit.MINUTES)
    void replicaSetReadinessAuthenticatesAndRejectsWrongIdentityWithoutRebootstrap() throws Exception {
        GenericContainer<?> mongo = MongoTestSupport.newAuthenticatedMongoContainer(
                "support-rs", ROOT_USER, ROOT_PASSWORD, false);
        try {
            MongoTestSupport.startAuthenticatedReplicaSet(mongo, "support-rs", ROOT_USER, ROOT_PASSWORD);
            runRootCommand(mongo, "db.getSiblingDB('fraud_alerts').getCollection('restart_probe')"
                    + ".insertOne({_id:'preserved',value:1});");
            String originalContainerId = mongo.getContainerId();

            try (MongoClient applicationClient = MongoTestSupport.awaitReplicaSetReadyAfterRestart(
                    mongo, originalContainerId, "support-rs", "fraud_alerts",
                    (host, mappedPort) -> applicationClient(host, mappedPort, ROOT_PASSWORD))) {
                Document preserved = applicationClient.getDatabase("fraud_alerts")
                        .getCollection("restart_probe").find(new Document("_id", "preserved")).first();
                assertThat(preserved).containsEntry("value", 1);
            }

            assertThatThrownBy(() -> MongoTestSupport.awaitReplicaSetReadyAfterRestart(
                    mongo, originalContainerId, "wrong-rs", "fraud_alerts",
                    (host, mappedPort) -> applicationClient(host, mappedPort, ROOT_PASSWORD)))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("MongoDB replica set mismatch");

            assertThatThrownBy(() -> MongoTestSupport.awaitReplicaSetReadyAfterRestart(
                    mongo, originalContainerId, "support-rs", "fraud_alerts",
                    (host, mappedPort) -> applicationClient(host, mappedPort, "invalid-password")))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("MongoDB post-restart readiness failed")
                    .satisfies(failure -> assertThat(failure.getMessage())
                            .doesNotContain("invalid-password", ROOT_PASSWORD));
        } finally {
            if (mongo.isRunning()) {
                mongo.stop();
            }
        }
    }

    private static void runRootCommand(GenericContainer<?> mongo, String javascript) throws Exception {
        var result = mongo.execInContainer("mongosh", "--quiet", "--host", "127.0.0.1",
                "--username", ROOT_USER, "--password", ROOT_PASSWORD,
                "--authenticationDatabase", "admin", "--eval", javascript);
        assertThat(result.getExitCode()).as(result.getStderr()).isZero();
    }

    private static boolean inspectContainerRunning(GenericContainer<?> mongo) {
        return mongo.getDockerClient().inspectContainerCmd(mongo.getContainerId()).exec().getState().getRunning();
    }

    private static MongoClient applicationClient(String host, int mappedPort, String password) {
        return MongoClients.create("mongodb://" + ROOT_USER + ":" + password + "@" + host + ":" + mappedPort
                + "/?authSource=admin&directConnection=true&timeoutMS=5000&serverSelectionTimeoutMS=5000"
                + "&connectTimeoutMS=1000&socketTimeoutMS=5000");
    }
}
