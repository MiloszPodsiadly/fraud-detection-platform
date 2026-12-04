package com.frauddetection.alert.regulated;

import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class CiBuildxWorkflowPolicyTest {

    private static final String BUILD_ID = "build-release-image";
    private static final String BUILD_TAG = "fdp39-alert-service:${{ github.sha }}";
    private static final String WORKFLOW_TEMPLATE = """
            jobs:
              fdp39-release-governance:
                steps:
                  - name: Build release image
                    id: build-release-image
                    uses: docker/build-push-action@c3c9e263c25d99ce0380d002d59b67737d91b0dc
                    with:
                      context: .
                      file: %s
                      platforms: ${{ steps.security-policy.outputs.image_platform }}
                      push: false
                      outputs: type=oci,dest=release-image.oci.tar
                      pull: true
                      provenance: false
                      tags: fdp39-alert-service:${{ github.sha }}
                      build-args: |
                        MODULE_NAME=alert-service
                  - name: Load the exported release OCI image
                    run: docker load --input release-image.oci.tar
                  - name: Scan release image
                    uses: ./.github/actions/scan-built-image
                    with:
                      image-ref: fdp39-alert-service:${{ github.sha }}
                      build-digest: %s
                      build-metadata: %s
                      oci-archive-path: release-image.oci.tar
            """;

    @Test
    void rejectsWrongDockerfileForProductionImage() {
        Map<String, Object> workflow = releaseWorkflow("deployment/Dockerfile.unreviewed",
                "${{ steps." + BUILD_ID + ".outputs.digest }}",
                "${{ steps." + BUILD_ID + ".outputs.metadata }}");

        assertThat(violations(workflow))
                .anySatisfy(message -> assertThat(message).contains("Buildx file must equal deployment/Dockerfile.backend"));
    }

    @Test
    void rejectsFixtureDockerfileUsedAsReleaseImageEvenWhenFixtureBuildIsSeparatelyAllowed() {
        Map<String, Object> workflow = releaseWorkflow("deployment/Dockerfile.alert-service-fdp38-fixture",
                "${{ steps." + BUILD_ID + ".outputs.digest }}",
                "${{ steps." + BUILD_ID + ".outputs.metadata }}");

        assertThat(violations(workflow))
                .anySatisfy(message -> assertThat(message).contains("Buildx file must equal deployment/Dockerfile.backend"));
    }

    @Test
    void rejectsMissingBuildxOutputEvidence() {
        Map<String, Object> workflow = releaseWorkflow("deployment/Dockerfile.backend", "", "");

        assertThat(violations(workflow))
                .anySatisfy(message -> assertThat(message).contains("Buildx build-digest"))
                .anySatisfy(message -> assertThat(message).contains("Buildx build-metadata"));
    }

    @Test
    void rejectsProvenanceIndexForLocalScanImage() {
        Map<String, Object> workflow = releaseWorkflow("deployment/Dockerfile.backend",
                "${{ steps." + BUILD_ID + ".outputs.digest }}",
                "${{ steps." + BUILD_ID + ".outputs.metadata }}");
        Map<String, Object> buildStep = CiBuildxWorkflowPolicy.steps(CiBuildxWorkflowPolicy.job(
                        workflow, "fdp39-release-governance")).stream()
                .filter(step -> BUILD_ID.equals(step.get("id")))
                .findFirst()
                .orElseThrow();
        CiBuildxWorkflowPolicy.nestedMap(buildStep, "with").remove("provenance");

        assertThat(violations(workflow))
                .anySatisfy(message -> assertThat(message).contains("disable attached provenance indexes"));
    }

    @Test
    void rejectsWrongPlatformAndWrongLoadedArchive() {
        String yaml = WORKFLOW_TEMPLATE.formatted("deployment/Dockerfile.backend",
                "${{ steps." + BUILD_ID + ".outputs.digest }}",
                "${{ steps." + BUILD_ID + ".outputs.metadata }}")
                .replace("platforms: ${{ steps.security-policy.outputs.image_platform }}", "platforms: linux/arm64")
                .replace("docker load --input release-image.oci.tar", "docker load --input other-image.oci.tar");
        Map<String, Object> workflow = CiBuildxWorkflowPolicy.parse(yaml);

        assertThat(violations(workflow))
                .anySatisfy(message -> assertThat(message).contains("Buildx platforms"))
                .anySatisfy(message -> assertThat(message).contains("OCI archive must be loaded exactly once"));
    }

    @Test
    void rejectsScannerBoundToDifferentOciArchive() {
        String yaml = WORKFLOW_TEMPLATE.formatted("deployment/Dockerfile.backend",
                "${{ steps." + BUILD_ID + ".outputs.digest }}",
                "${{ steps." + BUILD_ID + ".outputs.metadata }}")
                .replace("oci-archive-path: release-image.oci.tar", "oci-archive-path: another-image.oci.tar");
        Map<String, Object> workflow = CiBuildxWorkflowPolicy.parse(yaml);

        assertThat(violations(workflow))
                .anySatisfy(message -> assertThat(message).contains("Buildx oci-archive-path"));
    }

    @Test
    void rejectsDuplicateOrLateLoadsOfTheVerifiedOciArchive() {
        String valid = WORKFLOW_TEMPLATE.formatted("deployment/Dockerfile.backend",
                "${{ steps." + BUILD_ID + ".outputs.digest }}",
                "${{ steps." + BUILD_ID + ".outputs.metadata }}");
        String duplicateLoad = valid.replace("      - name: Scan release image\n",
                "      - name: Duplicate archive load\n"
                        + "        run: docker load --input release-image.oci.tar\n"
                        + "      - name: Scan release image\n");
        String lateLoad = valid
                .replace("        run: docker load --input release-image.oci.tar\n", "")
                .replace("          oci-archive-path: release-image.oci.tar\n",
                        "          oci-archive-path: release-image.oci.tar\n"
                                + "      - name: Late archive load\n"
                                + "        run: docker load --input release-image.oci.tar\n");

        assertThat(violations(CiBuildxWorkflowPolicy.parse(duplicateLoad)))
                .anySatisfy(message -> assertThat(message).contains("loaded more than once before scanning"));
        assertThat(violations(CiBuildxWorkflowPolicy.parse(lateLoad)))
                .anySatisfy(message -> assertThat(message).contains("scanner must consume the same loaded OCI archive"));
    }

    @Test
    void rejectsRegistryPullFallbackAfterTheBuildxExport() {
        String yaml = WORKFLOW_TEMPLATE.formatted("deployment/Dockerfile.backend",
                "${{ steps." + BUILD_ID + ".outputs.digest }}",
                "${{ steps." + BUILD_ID + ".outputs.metadata }}")
                .replace("      - name: Scan release image\n",
                        "      - name: Pull mutable registry image\n"
                                + "        run: docker pull fdp39-alert-service:${{ github.sha }}\n"
                                + "      - name: Scan release image\n");
        Map<String, Object> workflow = CiBuildxWorkflowPolicy.parse(yaml);

        assertThat(violations(workflow))
                .anySatisfy(message -> assertThat(message).contains("must not fall back to a registry image pull"));
    }

    @Test
    void rejectsWrongImageTagAndScannerReference() {
        String yaml = WORKFLOW_TEMPLATE.formatted("deployment/Dockerfile.backend",
                "${{ steps." + BUILD_ID + ".outputs.digest }}",
                "${{ steps." + BUILD_ID + ".outputs.metadata }}")
                .replace("tags: " + BUILD_TAG,
                        "tags: unverified-alert-service:${{ github.sha }}");
        Map<String, Object> workflow = CiBuildxWorkflowPolicy.parse(yaml);

        assertThat(violations(workflow))
                .anySatisfy(message -> assertThat(message).contains("Buildx tags"))
                .anySatisfy(message -> assertThat(message).contains("exactly one identity-bound image scan"));
    }

    @Test
    void rejectsDuplicateAndUnexpectedKafkaConsumerActionUses() {
        Map<String, Object> workflow = CiBuildxWorkflowPolicy.parse("""
                jobs:
                  expected-consumer:
                    steps:
                      - uses: ./.github/actions/load-kafka-test-image
                      - uses: ./.github/actions/load-kafka-test-image
                  extra-consumer:
                    steps:
                      - uses: ./.github/actions/load-kafka-test-image
                """);
        var counts = CiBuildxWorkflowPolicy.actionUseCounts(workflow, "./.github/actions/load-kafka-test-image");

        assertThat(CiBuildxWorkflowPolicy.actionUseViolations(
                counts, java.util.List.of("expected-consumer"), "Kafka loader"))
                .anySatisfy(message -> assertThat(message).contains("duplicate use"))
                .anySatisfy(message -> assertThat(message).contains("unexpected consumer"));
    }

    @Test
    void rejectsMissingKafkaConsumerAndAcceptsOrderIndependentConsumerSet() {
        Map<String, Integer> counts = Map.of("second-consumer", 1, "first-consumer", 1);

        assertThat(CiBuildxWorkflowPolicy.actionUseViolations(
                counts, java.util.List.of("first-consumer", "second-consumer"), "Kafka loader")).isEmpty();
        assertThat(CiBuildxWorkflowPolicy.actionUseViolations(
                counts, java.util.List.of("first-consumer", "second-consumer", "missing-consumer"), "Kafka loader"))
                .anySatisfy(message -> assertThat(message).contains("expected exactly one use in missing-consumer, found 0"));
    }

    @Test
    void acceptsPinnedBuildxImageWithSeparateDigestAndMetadataEvidence() {
        Map<String, Object> workflow = releaseWorkflow("deployment/Dockerfile.backend",
                "${{ steps." + BUILD_ID + ".outputs.digest }}",
                "${{ steps." + BUILD_ID + ".outputs.metadata }}");

        assertThat(violations(workflow)).isEmpty();
    }

    private Map<String, Object> releaseWorkflow(String dockerfile, String digestOutput, String metadataOutput) {
        return CiBuildxWorkflowPolicy.parse(WORKFLOW_TEMPLATE.formatted(dockerfile, digestOutput, metadataOutput));
    }

    private java.util.List<String> violations(Map<String, Object> workflow) {
        return CiBuildxWorkflowPolicy.buildViolations(workflow,
                new CiBuildxWorkflowPolicy.BuildExpectation(
                        "fdp39-release-governance",
                        BUILD_ID,
                        "deployment/Dockerfile.backend",
                        BUILD_TAG,
                        "MODULE_NAME=alert-service",
                        true
                ));
    }
}
