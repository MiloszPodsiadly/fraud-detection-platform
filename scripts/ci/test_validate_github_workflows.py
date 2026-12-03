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


class KafkaArtifactContractTest(unittest.TestCase):
    def setUp(self) -> None:
        root = validator_module.ROOT
        self.policy = json.loads((root / "scripts/security/config/security-policy.json").read_text(encoding="utf-8"))
        self.consumer_action = load_unique_yaml(root / ".github/actions/load-kafka-test-image/action.yml")
        self.compose_workflow = load_unique_yaml(root / ".github/workflows/docker-compose-ci.yml")
        self.identity_action = load_unique_yaml(root / ".github/actions/workflow-artifact-identity/action.yml")

    def validate(self) -> None:
        validate_kafka_artifact_contract(
            self.policy, self.consumer_action, self.compose_workflow, self.identity_action
        )

    def action_step(self, steps: list[dict], identifier: str) -> dict:
        return next(step for step in steps if step.get("id") == identifier)

    def test_current_same_run_kafka_contract_passes(self) -> None:
        self.validate()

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
