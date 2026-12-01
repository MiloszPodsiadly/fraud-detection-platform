package com.frauddetection.alert.regulated.chaos;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class RegulatedMutationLiveCheckpointChaosHarnessTest {

    @Test
    void fixtureCommandPreservesVerifiedJavaLauncherAndApplicationClasspath() {
        assertThat(RegulatedMutationLiveCheckpointChaosHarness.fixtureApplicationCommand(
                List.of("--spring.profiles.active=test,fdp38-live-runtime-checkpoint", "--server.port=8080")))
                .containsExactly(
                        "/usr/local/bin/exec-with-verified-temurin-java",
                        "-cp",
                        "/app/classes:/app/test-classes:/app/common-events-classes:/app/common-test-support-classes:/app/dependency/*",
                        "com.frauddetection.alert.AlertServiceApplication",
                        "--spring.profiles.active=test,fdp38-live-runtime-checkpoint",
                        "--server.port=8080"
                );
    }
}
