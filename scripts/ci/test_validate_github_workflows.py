#!/usr/bin/env python3
"""Negative and semantic controls for the strict GitHub YAML loader."""

from __future__ import annotations

import json
import tempfile
import unittest
import importlib.util
from pathlib import Path

validator_path = Path(__file__).with_name("validate-github-workflows.py")
validator_spec = importlib.util.spec_from_file_location("validate_github_workflows", validator_path)
if validator_spec is None or validator_spec.loader is None:
    raise RuntimeError("Unable to load the strict GitHub workflow validator")
validator_module = importlib.util.module_from_spec(validator_spec)
validator_spec.loader.exec_module(validator_module)

GitHubSafeLoader = validator_module.GitHubSafeLoader
load_unique_yaml = validator_module.load_unique_yaml
validate_composite_action = validator_module.validate_composite_action
validate_kafka_artifact_contract = validator_module.validate_kafka_artifact_contract
validate_fdp37_workflow_contract = validator_module.validate_fdp37_workflow_contract
validate_historical_maven_retry_contract = validator_module.validate_historical_maven_retry_contract
yaml = validator_module.yaml


class WorkflowYamlValidationTest(unittest.TestCase):
    def test_duplicate_key_is_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "duplicate.yml"
            path.write_text("jobs:\n  scan:\n    timeout-minutes: 10\n    timeout-minutes: 15\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "duplicate key 'timeout-minutes'"):
                load_unique_yaml(path)

    def test_on_is_a_string_key_under_github_yaml_semantics(self) -> None:
        document = yaml.load("on:\n  push:\njobs:\n  gate:\n    runs-on: ubuntu-latest\n", Loader=GitHubSafeLoader)
        self.assertIn("on", document)
        self.assertNotIn(True, document)

    def test_composite_action_requires_shell_for_run_steps(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "action.yml"
            document = {
                "name": "proof",
                "description": "proof action",
                "runs": {"using": "composite", "steps": [{"run": "echo ok"}]},
            }
            with self.assertRaisesRegex(ValueError, "must declare a shell"):
                validate_composite_action(path, document)

    def test_buildkit_failed_smoke_only_exposes_diagnostics(self) -> None:
        root = validator_module.ROOT
        job = load_unique_yaml(root / ".github/workflows/ci.yml")["jobs"]["hardened-buildkit"]
        scan_action = load_unique_yaml(root / ".github/actions/scan-built-image/action.yml")
        smoke, scan, upload = (
            next(step for step in job["steps"] if step.get("id") == name)
            for name in ("smoke", "scan", "upload")
        )
        self.assertIn("set -euo pipefail", smoke["run"])
        self.assertEqual(scan["if"], "${{ !cancelled() && steps.producer.outcome == 'success' }}")
        self.assertEqual(scan["with"]["upload-evidence"], "${{ steps.smoke.outcome == 'success' && 'true' || 'false' }}")
        self.assertEqual(
            upload["if"],
            "success() && steps.producer.outcome == 'success' && steps.smoke.outcome == 'success' && steps.scan.outcome == 'success'",
        )
        self.assertEqual(job["outputs"]["artifact_id"], "${{ steps.upload.outputs.artifact-id }}")
        diagnostics = next(step for step in job["steps"] if step["name"] == "Preserve BuildKit failure diagnostics")
        self.assertEqual(diagnostics["if"], "${{ failure() && !cancelled() }}")
        self.assertTrue(diagnostics["with"]["name"].startswith("buildkit-diagnostics-"))
        self.assertNotIn(".oci.tar", diagnostics["with"]["path"])
        scan_upload = next(step for step in scan_action["runs"]["steps"] if step.get("id") == "upload-image-security-evidence")
        self.assertEqual(scan_upload["if"], "always() && inputs.upload-evidence == 'true'")

    def test_image_sbom_uses_the_verified_syft_archive_and_same_immutable_docker_identity(self) -> None:
        root = validator_module.ROOT
        action = load_unique_yaml(root / ".github/actions/scan-built-image/action.yml")
        steps = action["runs"]["steps"]
        names = [step.get("name") for step in steps]
        restore = next(step for step in steps if step.get("id") == "syft-cache")
        acquire = next(step for step in steps if step.get("id") == "syft-tool")
        generate = next(step for step in steps if step.get("id") == "image-sbom")
        self.assertIn("actions/cache/restore@0057852bfaa89a56745cba8c7296529d2fc39830", restore["uses"])
        self.assertIn("actions/cache/save@0057852bfaa89a56745cba8c7296529d2fc39830", next(
            step for step in steps if step.get("name") == "Cache the verified Syft archive"
        )["uses"])
        self.assertIn("${{ steps.security-policy.outputs.syft_version }}", restore["with"]["key"])
        self.assertIn("linux-amd64", restore["with"]["key"])
        self.assertIn("${{ steps.security-policy.outputs.syft_linux_amd64_sha256 }}", restore["with"]["key"])
        self.assertEqual(acquire["run"], "node scripts/security/evidence/acquire-pinned-syft.mjs")
        self.assertEqual(acquire["env"]["SYFT_VERSION"], "${{ steps.security-policy.outputs.syft_version_number }}")
        self.assertEqual(acquire["env"]["SYFT_SHA256"], "${{ steps.security-policy.outputs.syft_linux_amd64_sha256 }}")
        self.assertIn('"$SYFT_EXECUTABLE" "$IMAGE_REF" --output "cyclonedx-json=$SBOM_OUTPUT"', generate["run"])
        self.assertEqual(generate["env"]["IMAGE_REF"], "docker:${{ steps.image-evidence.outputs.image-id-digest }}")
        self.assertNotIn("anchore/sbom-action", str(steps))
        self.assertLess(names.index("Acquire and verify the pinned Syft archive"), names.index("Generate CycloneDX SBOM for the built image"))


class KafkaArtifactContractTest(unittest.TestCase):
    def setUp(self) -> None:
        root = validator_module.ROOT
        self.policy = json.loads((root / "scripts/security/config/security-policy.json").read_text(encoding="utf-8"))
        self.consumer_action = load_unique_yaml(root / ".github/actions/load-kafka-test-image/action.yml")
        self.compose_workflow = load_unique_yaml(root / ".github/workflows/docker-compose-ci.yml")
        self.ci_workflow = load_unique_yaml(root / ".github/workflows/ci.yml")
        self.identity_action = load_unique_yaml(root / ".github/actions/workflow-artifact-identity/action.yml")

    def validate(self) -> None:
        validate_kafka_artifact_contract(
            self.policy, self.consumer_action, self.compose_workflow, self.identity_action
        )

    def action_step(self, steps: list[dict], identifier: str) -> dict:
        return next(step for step in steps if step.get("id") == identifier)

    def test_current_same_run_kafka_contract_passes(self) -> None:
        self.validate()

    def test_unrelated_compose_scan_failure_does_not_invalidate_kafka_consumer_proof(self) -> None:
        job = self.ci_workflow["jobs"]["kafka-image-consumer-evidence"]
        needs = job.get("needs", [])
        self.assertIn("compose-ci", needs)
        self.assertNotIn("compose-ci", self.policy["platformGate"]["kafkaImageRequiredStatusJobs"])
        self.assertTrue(any(step.get("name") == "Resolve effective Kafka artifacts from this workflow run"
                            for step in job["steps"]))
        self.assertFalse(any("KAFKA_CONSUMER_JOB_RESULTS" in str(step) for step in job["steps"]))
        self.assertIn("runtime-smoke", self.policy["platformGate"]["kafkaRuntimeEvidenceJobs"])

    def test_artifact_producer_map_matches_workflow_job_names_and_ids(self) -> None:
        root = validator_module.ROOT
        mapping = json.loads((root / "scripts/security/config/workflow-artifact-producers.json").read_text(encoding="utf-8"))
        compose_name = self.compose_workflow["name"]
        for artifact_base, producer in mapping["platformArtifacts"].items():
            job_id = producer["jobId"]
            if job_id in self.ci_workflow["jobs"]:
                job = self.ci_workflow["jobs"][job_id]
                expected_name = job.get("name", job_id)
                if "uses" in job:
                    called_workflow = load_unique_yaml(root / job["uses"].removeprefix("./"))
                    child_jobs = list(called_workflow["jobs"].values())
                    self.assertEqual(len(child_jobs), 1, artifact_base)
                    expected_name = f"{expected_name} / {child_jobs[0].get('name', next(iter(called_workflow['jobs'])))}"
            else:
                self.assertIn(job_id, self.compose_workflow["jobs"], artifact_base)
                workflow = self.compose_workflow
                expected_name = f"{compose_name} / {workflow['jobs'][job_id].get('name', job_id)}"
            self.assertEqual(producer["jobName"], expected_name, artifact_base)

        for job_id, producer in mapping["imageMatrixJobs"].items():
            self.assertIn(job_id, self.compose_workflow["jobs"])
            job_name = self.compose_workflow["jobs"][job_id].get("name", job_id)
            expected_prefix = f"{compose_name} / {job_name.removesuffix('${{ matrix.image.logicalName }}')}"
            self.assertEqual(producer["jobNamePrefix"], expected_prefix, job_id)

        image_inventory = json.loads(
            (root / "scripts/security/config/image-security-inventory.json").read_text(encoding="utf-8")
        )
        inventory_items = {
            item["artifactName"]: item
            for entries in image_inventory["groups"].values()
            for item in entries
        }
        for artifact_base, producer in mapping["sharedImageProducers"].items():
            self.assertIn(artifact_base, inventory_items)
            self.assertIsNone(producer["matrixCell"], artifact_base)
            self.assertNotIn(producer["jobId"], mapping["imageMatrixJobs"], artifact_base)
            self.assertIn(producer["jobId"], self.ci_workflow["jobs"], artifact_base)
            job = self.ci_workflow["jobs"][producer["jobId"]]
            self.assertEqual(producer["jobName"], job.get("name", producer["jobId"]), artifact_base)
            self.assertFalse(job.get("strategy", {}).get("matrix"), artifact_base)
            scan_steps = [
                step for step in job.get("steps", [])
                if step.get("uses") == "./.github/actions/scan-built-image"
                and step.get("with", {}).get("logical-name") == inventory_items[artifact_base]["logicalName"]
                and step.get("with", {}).get("artifact-name") == artifact_base
            ]
            self.assertEqual(len(scan_steps), 1, artifact_base)

        compose_caller = self.ci_workflow["jobs"]["compose-ci"]
        self.assertIn("hardened-buildkit", compose_caller.get("needs", []))
        self.assertEqual(compose_caller.get("with", {}).get("buildkit-producer-artifact-id"),
                         "${{ needs.hardened-buildkit.outputs.artifact_id }}")

        for section in ("kafkaConsumers", "kafkaRuntimeJobs"):
            for producer in mapping[section].values():
                job_id = producer["jobId"]
                if job_id in self.ci_workflow["jobs"]:
                    expected_name = self.ci_workflow["jobs"][job_id].get("name", job_id)
                else:
                    self.assertIn(job_id, self.compose_workflow["jobs"])
                    expected_name = f"{compose_name} / {self.compose_workflow['jobs'][job_id].get('name', job_id)}"
                if "matrixCell" in producer:
                    expected_name = expected_name.replace("${{ matrix.image.logicalName }}", producer["matrixCell"])
                self.assertEqual(producer["jobName"], expected_name, job_id)

    def test_partial_rerun_aggregators_have_read_scope_and_exact_integrity_downloads(self) -> None:
        ci_groups = {
            "fdp-image-scan-evidence": "artifact-ids",
            "kafka-image-consumer-evidence": "artifact-ids",
            "platform-security-gate": "artifact-ids",
        }
        for job_id, _ in ci_groups.items():
            job = self.ci_workflow["jobs"][job_id]
            self.assertEqual(job["permissions"].get("actions"), "read", job_id)
            self.assertEqual(job["permissions"].get("contents"), "read", job_id)
            downloads = [step for step in job.get("steps", [])
                         if str(step.get("uses", "")).startswith("actions/download-artifact@")]
            if job_id == "platform-security-gate":
                continue
            self.assertTrue(downloads, job_id)
            for step in downloads:
                self.assertIn("artifact-ids", step.get("with", {}), job_id)
                self.assertEqual(step["with"].get("digest-mismatch"), "error", job_id)
                self.assertNotIn("pattern", step.get("with", {}), job_id)

        compose_job = self.compose_workflow["jobs"]["image-scan-evidence"]
        self.assertEqual(compose_job["permissions"].get("actions"), "read")
        self.assertEqual(compose_job["permissions"].get("contents"), "read")
        downloads = [step for step in compose_job["steps"]
                     if str(step.get("uses", "")).startswith("actions/download-artifact@")]
        self.assertTrue(downloads)
        for step in downloads:
            self.assertIn("artifact-ids", step.get("with", {}))
            self.assertEqual(step["with"].get("digest-mismatch"), "error")
            self.assertNotIn("pattern", step.get("with", {}))

    def test_artifact_aggregators_require_successful_selection_downloads_and_validation(self) -> None:
        cases = [
            (self.ci_workflow, "fdp-image-scan-evidence", "images",
             ["download_image_artifacts"], "validate_image_evidence", "Upload FDP image scan evidence validation summary"),
            (self.ci_workflow, "kafka-image-consumer-evidence", "producer consumers runtime",
             ["download_kafka_producer", "download_kafka_consumers", "download_kafka_runtime"],
             "validate_kafka_artifacts", "Upload shared Kafka consumer validation summary"),
            (self.ci_workflow, "platform-security-gate", "platform",
             ["download_platform_artifacts"], "validate_platform_gate", "Upload the unified platform security evidence contract"),
            (self.compose_workflow, "image-scan-evidence", "images",
             ["download_image_artifacts"], "validate_image_evidence", "Upload image scan evidence validation summary"),
        ]
        for workflow, job_id, groups, download_ids, validation_id, upload_name in cases:
            with self.subTest(job=job_id):
                job = workflow["jobs"][job_id]
                steps = {step.get("id"): step for step in job.get("steps", []) if step.get("id")}
                selector = steps["create_selectors"]
                resolver = steps["resolve_artifacts"]
                required = steps["require_artifact_groups"]
                validation = steps[validation_id]
                self.assertIn("!cancelled()", selector.get("if", ""))
                self.assertIn("outcome == 'success'", selector.get("if", ""))
                self.assertIn("!cancelled()", resolver.get("if", ""))
                self.assertIn("steps.create_selectors.outcome == 'success'", resolver.get("if", ""))
                self.assertIn("!cancelled()", required.get("if", ""))
                self.assertIn("steps.resolve_artifacts.outcome == 'success'", required.get("if", ""))
                for group in groups.split():
                    self.assertIn(f"ARTIFACT_IDS_{group.upper()}", required.get("env", {}))
                    self.assertIn(f"test -n \"$ARTIFACT_IDS_{group.upper()}\"", required.get("run", ""))
                self.assertIn("!cancelled()", validation.get("if", ""))
                self.assertIn("steps.require_artifact_groups.outcome == 'success'", validation.get("if", ""))
                self.assertEqual(validation.get("env", {}).get("ARTIFACT_SELECTION_SHA256"),
                                 "${{ steps.resolve_artifacts.outputs.manifest_sha256 }}")
                for download_id in download_ids:
                    download = steps[download_id]
                    self.assertIn("!cancelled()", download.get("if", ""))
                    self.assertIn("steps.require_artifact_groups.outcome == 'success'", download.get("if", ""))
                    self.assertIn("!= ''", download.get("if", ""))
                    self.assertIn(f"steps.{download_id}.outcome == 'success'", validation.get("if", ""))
                upload = next(step for step in job["steps"] if step.get("name") == upload_name)
                self.assertIn("!cancelled()", upload.get("if", ""))
                self.assertIn(f"steps.{validation_id}.outcome == 'success'", upload.get("if", ""))

    def test_execution_only_jobs_have_no_unrelated_needs_edges_and_final_gate_keeps_all_proofs(self) -> None:
        docker_needs = self.ci_workflow["jobs"]["docker"].get("needs", [])
        self.assertEqual(docker_needs, ["hardened-buildkit"])
        architecture_needs = self.ci_workflow["jobs"]["analyst-console-frontend-architecture-gate"].get("needs", [])
        self.assertEqual(architecture_needs, [])
        final_needs = self.ci_workflow["jobs"]["platform-security-gate"].get("needs", [])
        required_final_jobs = self.policy["platformGate"]["requiredProducerJobs"]
        self.assertTrue(set(required_final_jobs).issubset(set(final_needs)))
        self.assertIn("compose-ci", final_needs)
        self.assertIn("docker", final_needs)

    def test_workflow_job_dependency_graphs_are_acyclic_and_resolve_locally(self) -> None:
        root = validator_module.ROOT
        workflow_paths = sorted((root / ".github/workflows").glob("*.yml"))
        workflow_paths += sorted((root / ".github/workflows").glob("*.yaml"))
        self.assertTrue(workflow_paths)

        for path in workflow_paths:
            workflow = load_unique_yaml(path)
            jobs = workflow["jobs"]
            graph: dict[str, list[str]] = {}
            for job_id, job in jobs.items():
                raw_needs = job.get("needs", [])
                dependencies = [raw_needs] if isinstance(raw_needs, str) else raw_needs
                self.assertIsInstance(dependencies, list, f"{path.name}::{job_id}")
                for dependency in dependencies:
                    self.assertIn(dependency, jobs, f"{path.name}::{job_id} needs unknown job {dependency}")
                graph[job_id] = dependencies

            visiting: set[str] = set()
            visited: set[str] = set()

            def visit(job_id: str, ancestry: list[str]) -> None:
                if job_id in visiting:
                    cycle = " -> ".join([*ancestry, job_id])
                    self.fail(f"{path.name} contains a job dependency cycle: {cycle}")
                if job_id in visited:
                    return
                visiting.add(job_id)
                for dependency in graph[job_id]:
                    visit(dependency, [*ancestry, job_id])
                visiting.remove(job_id)
                visited.add(job_id)

            for job_id in graph:
                visit(job_id, [])

    def test_rejects_wrong_consumer_prefix_and_tested_sha_source(self) -> None:
        steps = self.consumer_action["runs"]["steps"]
        identity = self.action_step(steps, "consumer_artifact_identity")
        identity["with"]["artifact-base"] = "unrelated-${{ github.job }}"
        with self.assertRaisesRegex(ValueError, "artifact-base"):
            self.validate()

        identity["with"]["artifact-base"] = "kafka-test-image-consumer-${{ github.job }}"
        identity["with"]["tested-git-sha"] = "${{ github.event.pull_request.head.sha }}"
        with self.assertRaisesRegex(ValueError, "tested-git-sha"):
            self.validate()

    def test_rejects_wrong_upload_output_payload_and_condition(self) -> None:
        steps = self.consumer_action["runs"]["steps"]
        upload = next(step for step in steps if step.get("uses", "").startswith("actions/upload-artifact@"))
        upload["with"]["name"] = "${{ steps.verify.outputs.artifact_name }}"
        with self.assertRaisesRegex(ValueError, "name"):
            self.validate()

        upload["with"]["name"] = "${{ steps.consumer_artifact_identity.outputs.artifact_name }}"
        upload["with"]["path"] = "target/unrelated.json"
        with self.assertRaisesRegex(ValueError, "path"):
            self.validate()

        upload["with"]["path"] = "target/kafka-test-image-evidence.json"
        upload["if"] = "always()"
        with self.assertRaisesRegex(ValueError, "upload condition"):
            self.validate()

    def test_rejects_missing_upload_and_duplicate_step_ids(self) -> None:
        steps = self.consumer_action["runs"]["steps"]
        steps.pop(next(index for index, step in enumerate(steps) if step.get("uses", "").startswith("actions/upload-artifact@")))
        with self.assertRaisesRegex(ValueError, "exactly one matching step"):
            self.validate()

        self.setUp()
        steps = self.consumer_action["runs"]["steps"]
        upload = next(step for step in steps if step.get("uses", "").startswith("actions/upload-artifact@"))
        upload["id"] = "consumer_artifact_identity"
        with self.assertRaisesRegex(ValueError, "duplicated"):
            self.validate()

    def test_rejects_missing_runtime_job_and_wrong_runtime_sha(self) -> None:
        required_job = self.policy["platformGate"]["kafkaRuntimeEvidenceJobs"][0]
        self.compose_workflow["jobs"].pop(required_job)
        with self.assertRaisesRegex(ValueError, "runtime job coverage mismatch"):
            self.validate()

        self.setUp()
        required_job = self.policy["platformGate"]["kafkaRuntimeEvidenceJobs"][0]
        steps = self.compose_workflow["jobs"][required_job]["steps"]
        identity = next(step for step in steps if step.get("uses") == "./.github/actions/workflow-artifact-identity")
        identity["with"]["tested-git-sha"] = "${{ github.event.pull_request.head.sha }}"
        with self.assertRaisesRegex(ValueError, "tested-git-sha"):
            self.validate()

    def test_rejects_wrong_runtime_prefix_output_and_payload(self) -> None:
        job_id = self.policy["platformGate"]["kafkaRuntimeEvidenceJobs"][0]
        steps = self.compose_workflow["jobs"][job_id]["steps"]
        identity = next(step for step in steps if step.get("uses") == "./.github/actions/workflow-artifact-identity")
        identity["with"]["artifact-base"] = "kafka-test-image-consumer-${{ github.job }}"
        with self.assertRaisesRegex(ValueError, "artifact-base"):
            self.validate()

        self.setUp()
        job_id = self.policy["platformGate"]["kafkaRuntimeEvidenceJobs"][0]
        steps = self.compose_workflow["jobs"][job_id]["steps"]
        upload = next(step for step in steps if step.get("uses", "").startswith("actions/upload-artifact@"))
        upload["with"]["name"] = "${{ steps.not_the_identity.outputs.artifact_name }}"
        with self.assertRaisesRegex(ValueError, "name"):
            self.validate()

        upload["with"]["name"] = "${{ steps.artifact_identity.outputs.artifact_name }}"
        upload["with"]["path"] = "target/kafka-test-image-evidence.json"
        with self.assertRaisesRegex(ValueError, "path"):
            self.validate()

    def test_rejects_broken_composite_run_attempt_or_output_binding(self) -> None:
        self.identity_action["runs"]["steps"][0]["env"]["GITHUB_RUN_ATTEMPT"] = "${{ github.run_id }}"
        with self.assertRaisesRegex(ValueError, "GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT"):
            self.validate()

        self.setUp()
        self.identity_action["outputs"]["artifact_name"]["value"] = "${{ steps.identity.outputs.artifact_suffix }}"
        with self.assertRaisesRegex(ValueError, "artifact_name"):
            self.validate()

    def test_comments_and_unrelated_steps_cannot_satisfy_artifact_contract(self) -> None:
        decoy_yaml = """\
name: Decoy Kafka consumer action
description: Contains artifact-looking text outside executable action references.
runs:
  using: composite
  steps:
    - name: Print a decoy artifact name
      shell: bash
      run: |
        echo 'uses: ./.github/actions/workflow-artifact-identity'
        echo 'artifact-base: kafka-test-image-consumer-${{ github.job }}'
        echo 'name: ${{ steps.consumer_artifact_identity.outputs.artifact_name }}'
# artifact-base: kafka-test-image-consumer-${{ github.job }}
"""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "decoy-action.yml"
            path.write_text(decoy_yaml, encoding="utf-8")
            self.consumer_action = load_unique_yaml(path)
            with self.assertRaisesRegex(ValueError, "exactly one matching step"):
                self.validate()


class Fdp37WorkflowContractTest(unittest.TestCase):
    def setUp(self) -> None:
        self.ci_workflow = load_unique_yaml(validator_module.ROOT / ".github/workflows/ci.yml")

    def validate(self) -> None:
        validate_fdp37_workflow_contract(self.ci_workflow)

    def test_current_fdp37_identity_and_artifact_dataflow_passes(self) -> None:
        self.validate()

    def test_rejects_wrong_build_output_tag_or_release_fixture_leakage(self) -> None:
        steps = self.ci_workflow["jobs"]["fdp37-production-image-chaos"]["steps"]
        build = next(step for step in steps if step.get("id") == "build-fdp37-image")
        build["with"]["outputs"] = "type=oci,dest=wrong-image.oci.tar"
        with self.assertRaisesRegex(ValueError, "Buildx inputs"):
            self.validate()

        self.setUp()
        steps = self.ci_workflow["jobs"]["fdp37-production-image-chaos"]["steps"]
        build = next(step for step in steps if step.get("id") == "build-fdp37-image")
        build["with"]["tags"] = "fdp37-alert-service:untrusted"
        with self.assertRaisesRegex(ValueError, "Buildx inputs"):
            self.validate()

        self.setUp()
        steps = self.ci_workflow["jobs"]["fdp37-production-image-chaos"]["steps"]
        build = next(step for step in steps if step.get("id") == "build-fdp37-image")
        build["with"]["file"] = "deployment/Dockerfile.alert-service-fdp38-fixture"
        with self.assertRaisesRegex(ValueError, "Buildx inputs"):
            self.validate()

    def test_rejects_missing_verified_load_and_arbitrary_kafka_artifact_id(self) -> None:
        steps = self.ci_workflow["jobs"]["fdp37-production-image-chaos"]["steps"]
        steps[:] = [step for step in steps if step.get("name") != "Load the exported FDP-37 OCI image"]
        with self.assertRaisesRegex(ValueError, "expected exactly one matching step"):
            self.validate()

        self.setUp()
        steps = self.ci_workflow["jobs"]["fdp37-production-image-chaos"]["steps"]
        loader = next(step for step in steps if step.get("uses") == "./.github/actions/load-kafka-test-image")
        loader["with"]["artifact-id"] = "15323946219"
        with self.assertRaisesRegex(ValueError, "exact approved producer artifact ID"):
            self.validate()

    def test_rejects_identity_read_from_untrusted_tag_or_missing_environment_handoff(self) -> None:
        steps = self.ci_workflow["jobs"]["fdp37-production-image-chaos"]["steps"]
        identity = next(step for step in steps if step.get("name") == "Record production-like image identity")
        identity["run"] = identity["run"].replace("${GITHUB_SHA}", "latest")
        with self.assertRaisesRegex(ValueError, "identity handoff"):
            self.validate()

        self.setUp()
        steps = self.ci_workflow["jobs"]["fdp37-production-image-chaos"]["steps"]
        identity = next(step for step in steps if step.get("name") == "Record production-like image identity")
        identity["run"] = identity["run"].replace('>> "$GITHUB_ENV"', '>> "$GITHUB_OUTPUT"')
        with self.assertRaisesRegex(ValueError, "identity handoff"):
            self.validate()


class HistoricalMavenRetryWorkflowContractTest(unittest.TestCase):
    def setUp(self) -> None:
        self.ci_workflow = load_unique_yaml(validator_module.ROOT / ".github/workflows/ci.yml")

    def validate(self) -> None:
        validate_historical_maven_retry_contract(self.ci_workflow)

    def test_current_historical_proofs_use_bounded_checksum_strict_retries(self) -> None:
        self.validate()

    def test_rejects_missing_retry_wrapper_or_strict_checksums(self) -> None:
        step = next(
            step for step in self.ci_workflow["jobs"]["fdp38-live-runtime-checkpoint-chaos"]["steps"]
            if step.get("name") == "Run FDP-38 live runtime checkpoint suite"
        )
        step["run"] = step["run"].replace("node scripts/security/scanners/run-maven-command-with-retries.mjs ", "")
        with self.assertRaisesRegex(ValueError, "bounded Maven retries and strict -C checksums"):
            self.validate()


if __name__ == "__main__":
    unittest.main()
