package com.frauddetection.alert.regulated;

import org.springframework.beans.factory.config.YamlMapFactoryBean;
import org.springframework.core.io.ByteArrayResource;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class CiBuildxWorkflowPolicy {
    private static final String APPROVED_BUILDX_ACTION =
            "docker/build-push-action@c3c9e263c25d99ce0380d002d59b67737d91b0dc";
    private static final String POLICY_PLATFORM = "${{ steps.security-policy.outputs.image_platform }}";
    private static final Pattern OCI_OUTPUT = Pattern.compile("^type=oci,dest=([A-Za-z0-9._/:-]+)$");
    private static final Pattern DOCKER_PULL = Pattern.compile("\\bdocker\\s+pull\\b");

    private CiBuildxWorkflowPolicy() {
    }

    static Map<String, Object> parse(String yaml) {
        YamlMapFactoryBean factory = new YamlMapFactoryBean();
        factory.setResources(new ByteArrayResource(yaml.getBytes(StandardCharsets.UTF_8)));
        Map<String, Object> parsed = factory.getObject();
        return parsed == null ? Map.of() : parsed;
    }

    static Map<String, Object> job(Map<String, Object> workflow, String jobId) {
        Map<String, Object> jobs = map(workflow.get("jobs"));
        return map(jobs.get(jobId));
    }

    static List<Map<String, Object>> jobs(Map<String, Object> workflow) {
        return map(workflow.get("jobs")).entrySet().stream()
                .filter(entry -> entry.getValue() instanceof Map<?, ?>)
                .map(entry -> map(entry.getValue()))
                .toList();
    }

    static Map<String, Object> nestedMap(Map<String, Object> parent, String key) {
        return map(parent.get(key));
    }

    static List<String> jobsUsingAction(Map<String, Object> workflow, String action) {
        Map<String, Object> workflowJobs = map(workflow.get("jobs"));
        return workflowJobs.entrySet().stream()
                .filter(entry -> steps(map(entry.getValue())).stream()
                        .anyMatch(step -> action.equals(string(step.get("uses")))))
                .map(Map.Entry::getKey)
                .sorted()
                .toList();
    }

    static Map<String, Integer> actionUseCounts(Map<String, Object> workflow, String action) {
        Map<String, Integer> counts = new HashMap<>();
        Map<String, Object> workflowJobs = map(workflow.get("jobs"));
        for (Map.Entry<String, Object> entry : workflowJobs.entrySet()) {
            int count = (int) steps(map(entry.getValue())).stream()
                    .filter(step -> action.equals(string(step.get("uses"))))
                    .count();
            if (count > 0) counts.put(entry.getKey(), count);
        }
        return Map.copyOf(counts);
    }

    static List<String> actionUseViolations(Map<String, Integer> counts, List<String> expectedJobs, String action) {
        List<String> violations = new ArrayList<>();
        Set<String> expected = new HashSet<>(expectedJobs);
        if (expected.size() != expectedJobs.size()) {
            violations.add(action + ": expected consumer list contains duplicate jobs");
        }
        for (String job : expected) {
            int count = counts.getOrDefault(job, 0);
            if (count != 1) violations.add(action + ": expected exactly one use in " + job + ", found " + count);
        }
        for (Map.Entry<String, Integer> entry : counts.entrySet()) {
            if (!expected.contains(entry.getKey())) {
                violations.add(action + ": unexpected consumer job " + entry.getKey());
            }
            if (entry.getValue() != 1) {
                violations.add(action + ": duplicate use in consumer job " + entry.getKey());
            }
        }
        return List.copyOf(violations);
    }

    static List<Map<String, Object>> steps(Map<String, Object> job) {
        Object value = job.get("steps");
        if (!(value instanceof List<?> values)) {
            return List.of();
        }
        return values.stream().filter(Map.class::isInstance).map(CiBuildxWorkflowPolicy::map).toList();
    }

    static List<String> buildViolations(Map<String, Object> workflow,
                                        BuildExpectation expectation) {
        List<String> violations = new ArrayList<>();
        Map<String, Object> job = job(workflow, expectation.jobId());
        if (job.isEmpty()) {
            return List.of(expectation.jobId() + ": required CI job is missing");
        }
        List<Map<String, Object>> jobSteps = steps(job);
        if (jobSteps.stream().anyMatch(step -> DOCKER_PULL.matcher(string(step.get("run"))).find())) {
            violations.add(expectation.jobId() + ": the Buildx verification job must not fall back to a registry image pull");
        }
        List<Map<String, Object>> matching = jobSteps.stream()
                .filter(step -> expectation.buildId().equals(string(step.get("id"))))
                .toList();
        if (matching.size() != 1) {
            violations.add(expectation.jobId() + ": expected exactly one Buildx step with id " + expectation.buildId());
            return violations;
        }
        Map<String, Object> build = matching.getFirst();
        String uses = string(build.get("uses"));
        if (!APPROVED_BUILDX_ACTION.equals(uses)) {
            violations.add(expectation.jobId() + ": image must use the approved commit-pinned docker/build-push-action");
        }
        Map<String, Object> with = map(build.get("with"));
        requireEqual(violations, expectation, with, "context", ".");
        requireEqual(violations, expectation, with, "file", expectation.dockerfile());
        requireEqual(violations, expectation, with, "tags", expectation.imageTag());
        requireEqual(violations, expectation, with, "platforms", expectation.platform());
        if (!Boolean.FALSE.equals(with.get("push"))) {
            violations.add(expectation.jobId() + ": test image must not be pushed to a registry");
        }
        if (!Boolean.FALSE.equals(with.get("provenance"))) {
            violations.add(expectation.jobId() + ": local scanned image builds must disable attached provenance indexes so the loaded platform manifest identity remains verifiable");
        }
        if (!Boolean.TRUE.equals(with.get("pull"))) {
            violations.add(expectation.jobId() + ": Buildx must resolve the pinned Dockerfile inputs");
        }
        if (expectation.buildArg() != null && !expectation.buildArg().equals(string(with.get("build-args")))) {
            violations.add(expectation.jobId() + ": image build argument does not identify the expected application module");
        }
        int buildIndex = indexOfStep(jobSteps, expectation.buildId());
        String archivePath = null;
        String outputs = string(with.get("outputs"));
        if (!outputs.isEmpty()) {
            Matcher output = OCI_OUTPUT.matcher(outputs);
            if (!output.matches()) {
                violations.add(expectation.jobId() + ": Buildx must export exactly one named OCI archive");
            } else {
                archivePath = output.group(1);
                List<Integer> loadIndexes = new ArrayList<>();
                for (int index = buildIndex + 1; index < jobSteps.size(); index++) {
                    if (loadsArchive(jobSteps.get(index), archivePath)) loadIndexes.add(index);
                }
                if (loadIndexes.size() != 1) {
                    violations.add(expectation.jobId() + ": the same Buildx OCI archive must be loaded exactly once before use");
                }
            }
        } else if (!Boolean.TRUE.equals(with.get("load"))) {
            violations.add(expectation.jobId() + ": Buildx must load the tested image or export a verified OCI archive");
        }
        if (expectation.requireScanOutput()) {
            String imageId = string(with.get("tags"));
            List<Map<String, Object>> scannerSteps = jobSteps.stream()
                    .filter(step -> "./.github/actions/scan-built-image".equals(string(step.get("uses"))))
                    .filter(step -> imageId.equals(string(map(step.get("with")).get("image-ref"))))
                    .toList();
            if (scannerSteps.size() != 1) {
                violations.add(expectation.jobId() + ": built image must have exactly one identity-bound image scan");
            } else {
                Map<String, Object> scanner = scannerSteps.getFirst();
                int scanIndex = jobSteps.indexOf(scanner);
                Map<String, Object> scanWith = map(scanner.get("with"));
                requireEqual(violations, expectation, scanWith, "build-digest",
                        "${{ steps." + expectation.buildId() + ".outputs.digest }}");
                requireEqual(violations, expectation, scanWith, "build-metadata",
                        "${{ steps." + expectation.buildId() + ".outputs.metadata }}");
                if (archivePath == null) {
                    violations.add(expectation.jobId() + ": scanned image must use the verified Buildx OCI archive");
                } else {
                    requireEqual(violations, expectation, scanWith, "oci-archive-path", archivePath);
                    int loadIndex = -1;
                    for (int index = buildIndex + 1; index < scanIndex; index++) {
                        if (loadsArchive(jobSteps.get(index), archivePath)) {
                            if (loadIndex >= 0) {
                                violations.add(expectation.jobId() + ": Buildx OCI archive is loaded more than once before scanning");
                                break;
                            }
                            loadIndex = index;
                        }
                    }
                    if (loadIndex < 0 || scanIndex <= loadIndex) {
                        violations.add(expectation.jobId() + ": scanner must consume the same loaded OCI archive after Buildx export");
                    }
                }
            }
        }
        return List.copyOf(violations);
    }

    static List<BuildUse> buildUses(Map<String, Object> workflow, String dockerfile) {
        Map<String, Object> workflowJobs = map(workflow.get("jobs"));
        List<BuildUse> uses = new ArrayList<>();
        for (Map.Entry<String, Object> jobEntry : workflowJobs.entrySet()) {
            Map<String, Object> job = map(jobEntry.getValue());
            for (Map<String, Object> step : steps(job)) {
                if (string(step.get("uses")).startsWith("docker/build-push-action@")
                        && dockerfile.equals(string(map(step.get("with")).get("file")))) {
                    uses.add(new BuildUse(jobEntry.getKey(), string(step.get("id")),
                            string(map(step.get("with")).get("tags"))));
                }
            }
        }
        return List.copyOf(uses);
    }

    static List<String> fixtureBuildViolations(Map<String, Object> workflow) {
        List<String> violations = new ArrayList<>();
        List<BuildUse> uses = buildUses(workflow, "deployment/Dockerfile.alert-service-fdp38-fixture");
        for (BuildUse use : uses) {
            if (!use.jobId().equals("fdp38-live-runtime-checkpoint-chaos")
                    && !use.jobId().equals("fdp39-release-governance")) {
                violations.add("Fixture Dockerfile is built by an unapproved CI job: " + use.jobId());
            }
        }
        if (uses.size() != 2) {
            violations.add("The fixture Dockerfile must have exactly one Buildx use in FDP-38 and one in FDP-39");
        }
        for (BuildExpectation expected : List.of(
                new BuildExpectation("fdp38-live-runtime-checkpoint-chaos", "build-fdp38-fixture",
                        "deployment/Dockerfile.alert-service-fdp38-fixture",
                        "fdp38-alert-service-test-fixture:${{ github.sha }}", null, true),
                new BuildExpectation("fdp39-release-governance", "build-fdp39-fixture-image",
                        "deployment/Dockerfile.alert-service-fdp38-fixture",
                        "fdp38-alert-service-test-fixture:${{ github.sha }}", null, true))) {
            long expectedUses = uses.stream()
                    .filter(use -> use.jobId().equals(expected.jobId()))
                    .filter(use -> use.buildId().equals(expected.buildId()))
                    .filter(use -> use.imageTag().equals(expected.imageTag()))
                    .count();
            if (expectedUses != 1) {
                violations.add(expected.jobId() + ": expected exactly one separately tagged fixture image build");
            }
            violations.addAll(buildViolations(workflow, expected));
        }
        return List.copyOf(violations);
    }

    private static void requireEqual(List<String> violations,
                                     BuildExpectation expectation,
                                     Map<String, Object> values,
                                     String key,
                                     String expected) {
        if (!expected.equals(string(values.get(key)))) {
            violations.add(expectation.jobId() + ": Buildx " + key + " must equal " + expected);
        }
    }

    private static int indexOfStep(List<Map<String, Object>> steps, String id) {
        for (int index = 0; index < steps.size(); index++) {
            if (id.equals(string(steps.get(index).get("id")))) return index;
        }
        return -1;
    }

    private static boolean loadsArchive(Map<String, Object> step, String archivePath) {
        String run = string(step.get("run")).replaceAll("[\\\"']", "").replaceAll("\\s+", " ").trim();
        Map<String, Object> environment = map(step.get("env"));
        if (run.contains("docker load --input " + archivePath)) return true;
        return run.contains("docker load --input $OCI_ARCHIVE_PATH")
                && archivePath.equals(string(environment.get("OCI_ARCHIVE_PATH")));
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object value) {
        if (!(value instanceof Map<?, ?>)) {
            return Map.of();
        }
        return (Map<String, Object>) value;
    }

    private static String string(Object value) {
        return value == null ? "" : String.valueOf(value).trim();
    }

    record BuildExpectation(String jobId,
                            String buildId,
                            String dockerfile,
                            String imageTag,
                            String buildArg,
                            boolean requireScanOutput,
                            String platform) {
        BuildExpectation(String jobId,
                         String buildId,
                         String dockerfile,
                         String imageTag,
                         String buildArg,
                         boolean requireScanOutput) {
            this(jobId, buildId, dockerfile, imageTag, buildArg, requireScanOutput, POLICY_PLATFORM);
        }
    }

    record BuildUse(String jobId, String buildId, String imageTag) {
    }
}
