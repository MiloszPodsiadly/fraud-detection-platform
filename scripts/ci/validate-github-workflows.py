#!/usr/bin/env python3
"""Strictly parse GitHub workflow/action YAML and validate composite metadata."""

from __future__ import annotations

import copy
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

import yaml


ROOT = Path(__file__).resolve().parents[2]
EXPECTED_PYYAML = "6.0.4"
EXPECTED_ACTIONLINT = "1.7.12"
ACTION_ID = re.compile(r"^[A-Za-z_][A-Za-z0-9_-]*$")
ARTIFACT_IDENTITY_ACTION = "./.github/actions/workflow-artifact-identity"
UPLOAD_ARTIFACT_ACTION = "actions/upload-artifact@"
GITHUB_SHA_EXPRESSION = "${{ github.sha }}"


class GitHubSafeLoader(yaml.SafeLoader):
    yaml_implicit_resolvers = copy.deepcopy(yaml.SafeLoader.yaml_implicit_resolvers)


for first_character, resolvers in list(GitHubSafeLoader.yaml_implicit_resolvers.items()):
    GitHubSafeLoader.yaml_implicit_resolvers[first_character] = [
        (tag, pattern) for tag, pattern in resolvers if tag != "tag:yaml.org,2002:bool"
    ]
GitHubSafeLoader.add_implicit_resolver(
    "tag:yaml.org,2002:bool", re.compile(r"^(?:true|false)$", re.IGNORECASE), list("tTfF")
)


def display_path(path: Path) -> str:
    try:
        return path.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return path.as_posix()


def construct_unique_mapping(loader: GitHubSafeLoader, node: yaml.MappingNode, deep: bool = False) -> dict[Any, Any]:
    loader.flatten_mapping(node)
    mapping: dict[Any, Any] = {}
    for key_node, value_node in node.value:
        key = loader.construct_object(key_node, deep=deep)
        try:
            duplicate = key in mapping
        except TypeError as error:
            raise yaml.constructor.ConstructorError(
                "while constructing a mapping", node.start_mark, "unhashable mapping key", key_node.start_mark
            ) from error
        if duplicate:
            raise yaml.constructor.ConstructorError(
                "while constructing a mapping", node.start_mark, f"duplicate key {key!r}", key_node.start_mark
            )
        mapping[key] = loader.construct_object(value_node, deep=deep)
    return mapping


GitHubSafeLoader.add_constructor(yaml.resolver.BaseResolver.DEFAULT_MAPPING_TAG, construct_unique_mapping)


def load_unique_yaml(path: Path) -> Any:
    try:
        return yaml.load(path.read_text(encoding="utf-8"), Loader=GitHubSafeLoader)
    except yaml.YAMLError as error:
        raise ValueError(f"{display_path(path)}: {error}") from error


def validate_composite_action(path: Path, document: Any) -> None:
    relative = display_path(path)
    if not isinstance(document, dict):
        raise ValueError(f"{relative}: action metadata must be a mapping")
    for required in ("name", "description", "runs"):
        expected_type = dict if required == "runs" else str
        if not isinstance(document.get(required), expected_type):
            raise ValueError(f"{relative}: {required} is required with the composite-action schema type")
    if not document["name"].strip() or not document["description"].strip():
        raise ValueError(f"{relative}: name and description must be non-empty")
    for section in ("inputs", "outputs"):
        value = document.get(section, {})
        if not isinstance(value, dict):
            raise ValueError(f"{relative}: {section} must be a mapping")
        for identifier, definition in value.items():
            if not isinstance(identifier, str) or not ACTION_ID.fullmatch(identifier) or not isinstance(definition, dict):
                raise ValueError(f"{relative}: {section} contains an invalid identifier or definition")
            if not isinstance(definition.get("description"), str) or not definition["description"].strip():
                raise ValueError(f"{relative}: {section}.{identifier}.description must be non-empty")
            if section == "inputs" and "required" in definition and not isinstance(definition["required"], bool):
                raise ValueError(f"{relative}: inputs.{identifier}.required must be boolean")
            if section == "outputs" and "value" in definition and not isinstance(definition["value"], str):
                raise ValueError(f"{relative}: outputs.{identifier}.value must be a string")

    runs = document["runs"]
    if runs.get("using") != "composite" or not isinstance(runs.get("steps"), list) or not runs["steps"]:
        raise ValueError(f"{relative}: runs must declare composite using and a non-empty steps list")
    allowed_step_keys = {
        "id", "if", "name", "uses", "run", "shell", "with", "env", "working-directory",
        "continue-on-error", "timeout-minutes",
    }
    for index, step in enumerate(runs["steps"], start=1):
        if not isinstance(step, dict) or set(step) - allowed_step_keys:
            raise ValueError(f"{relative}: composite step {index} has an invalid shape or unsupported keys")
        has_run = isinstance(step.get("run"), str)
        has_uses = isinstance(step.get("uses"), str)
        if has_run == has_uses:
            raise ValueError(f"{relative}: composite step {index} must define exactly one of run or uses")
        if has_run and (not isinstance(step.get("shell"), str) or not step["shell"].strip()):
            raise ValueError(f"{relative}: composite run step {index} must declare a shell")


def _validate_unique_step_ids(steps: list[Any], location: str) -> None:
    seen: set[str] = set()
    for index, step in enumerate(steps, start=1):
        if not isinstance(step, dict):
            raise ValueError(f"{location}: step {index} must be a mapping")
        identifier = step.get("id")
        if identifier is None:
            continue
        if not isinstance(identifier, str) or not ACTION_ID.fullmatch(identifier):
            raise ValueError(f"{location}: step {index} has an invalid id")
        if identifier in seen:
            raise ValueError(f"{location}: step id {identifier!r} is duplicated")
        seen.add(identifier)


def _require_step_mapping(step: Any, field: str, expected: dict[str, str], location: str) -> None:
    value = step.get(field) if isinstance(step, dict) else None
    if not isinstance(value, dict) or any(value.get(key) != expected_value for key, expected_value in expected.items()):
        raise ValueError(f"{location}: {field} must bind {', '.join(expected)} to the expected values")


def _find_exactly_one_step(steps: list[Any], predicate: Any, location: str) -> tuple[int, dict[str, Any]]:
    matches = [(index, step) for index, step in enumerate(steps)
               if isinstance(step, dict) and predicate(step)]
    if len(matches) != 1:
        raise ValueError(f"{location}: expected exactly one matching step, found {len(matches)}")
    return matches[0]


def _validate_identity_composite(action: Any) -> None:
    location = ".github/actions/workflow-artifact-identity/action.yml"
    if not isinstance(action, dict):
        raise ValueError(f"{location}: action must be a mapping")
    inputs = action.get("inputs")
    outputs = action.get("outputs")
    artifact_base_input = inputs.get("artifact-base") if isinstance(inputs, dict) else None
    tested_sha_input = inputs.get("tested-git-sha") if isinstance(inputs, dict) else None
    if not isinstance(artifact_base_input, dict) or artifact_base_input.get("required") is not False \
            or artifact_base_input.get("default") != "":
        raise ValueError(f"{location}: artifact-base must remain optional with an empty default")
    if not isinstance(tested_sha_input, dict) or tested_sha_input.get("required") is not True:
        raise ValueError(f"{location}: tested-git-sha must be a required input")
    if not isinstance(outputs, dict):
        raise ValueError(f"{location}: outputs must be a mapping")
    artifact_name_output = outputs.get("artifact_name")
    artifact_suffix_output = outputs.get("artifact_suffix")
    if not isinstance(artifact_name_output, dict) \
            or artifact_name_output.get("value") != "${{ steps.identity.outputs.artifact_name }}":
        raise ValueError(f"{location}: artifact_name must expose the helper output")
    if not isinstance(artifact_suffix_output, dict) \
            or artifact_suffix_output.get("value") != "${{ steps.identity.outputs.artifact_suffix }}":
        raise ValueError(f"{location}: artifact_suffix must expose the helper output")

    runs = action.get("runs")
    steps = runs.get("steps") if isinstance(runs, dict) else None
    if not isinstance(steps, list):
        raise ValueError(f"{location}: composite steps are missing")
    _validate_unique_step_ids(steps, location)
    _, helper = _find_exactly_one_step(steps, lambda step: step.get("id") == "identity", location)
    if helper.get("shell") != "bash" or helper.get("run") != "node scripts/security/evidence/workflow-artifact-name.mjs":
        raise ValueError(f"{location}: identity step must execute the shared artifact-name helper")
    _require_step_mapping(helper, "env", {
        "ARTIFACT_BASE": "${{ inputs.artifact-base }}",
        "GITHUB_RUN_ID": "${{ github.run_id }}",
        "GITHUB_RUN_ATTEMPT": "${{ github.run_attempt }}",
        "TESTED_GIT_SHA": "${{ inputs.tested-git-sha }}",
    }, location)


def _artifact_upload(steps: list[Any], identity_id: str, condition: str, payload: str, location: str) -> tuple[int, dict[str, Any]]:
    index, upload = _find_exactly_one_step(
        steps,
        lambda step: isinstance(step.get("uses"), str) and step["uses"].startswith(UPLOAD_ARTIFACT_ACTION),
        location,
    )
    if upload.get("if") != condition:
        raise ValueError(f"{location}: upload condition must be {condition!r}")
    output_reference = "${{ steps." + identity_id + ".outputs.artifact_name }}"
    _require_step_mapping(upload, "with", {
        "name": output_reference,
        "path": payload,
        "if-no-files-found": "error",
    }, location)
    return index, upload


def _validate_artifact_identity_step(
    steps: list[Any], prefix: str, identity_id: str | None, condition: str, payload: str, location: str,
) -> None:
    _validate_unique_step_ids(steps, location)
    identity_index, identity = _find_exactly_one_step(
        steps, lambda step: step.get("uses") == ARTIFACT_IDENTITY_ACTION, location,
    )
    actual_id = identity.get("id")
    if not isinstance(actual_id, str) or (identity_id is not None and actual_id != identity_id):
        raise ValueError(f"{location}: artifact identity step must have the expected unique id")
    if identity.get("if") != condition:
        raise ValueError(f"{location}: identity condition must be {condition!r}")
    expected_base = prefix + "-${{ github.job }}"
    _require_step_mapping(identity, "with", {
        "artifact-base": expected_base,
        "tested-git-sha": GITHUB_SHA_EXPRESSION,
    }, location)
    upload_index, _ = _artifact_upload(steps, actual_id, condition, payload, location)
    if identity_index >= upload_index:
        raise ValueError(f"{location}: identity step must run before its artifact upload")


def validate_kafka_artifact_contract(
    policy: Any, kafka_consumer_action: Any, compose_workflow: Any, identity_action: Any,
) -> None:
    """Validate same-run Kafka artifact naming from parsed YAML structure and central policy."""
    location = "Kafka artifact identity contract"
    if not isinstance(policy, dict) or not isinstance(policy.get("platformGate"), dict):
        raise ValueError(f"{location}: central platform security policy is missing")
    gate = policy["platformGate"]
    consumer_prefix = gate.get("kafkaImageConsumerArtifactPrefix")
    runtime_prefix = gate.get("kafkaRuntimeEvidenceArtifactPrefix")
    runtime_jobs = gate.get("kafkaRuntimeEvidenceJobs")
    if not isinstance(consumer_prefix, str) or not consumer_prefix or not isinstance(runtime_prefix, str) or not runtime_prefix:
        raise ValueError(f"{location}: Kafka artifact prefixes are missing from central policy")
    if not isinstance(runtime_jobs, list) or not runtime_jobs or any(not isinstance(job, str) or not job for job in runtime_jobs):
        raise ValueError(f"{location}: required Kafka runtime jobs are missing from central policy")
    if len(runtime_jobs) != len(set(runtime_jobs)):
        raise ValueError(f"{location}: central policy repeats a Kafka runtime job")

    _validate_identity_composite(identity_action)

    consumer_runs = kafka_consumer_action.get("runs") if isinstance(kafka_consumer_action, dict) else None
    consumer_steps = consumer_runs.get("steps") if isinstance(consumer_runs, dict) else None
    if not isinstance(consumer_steps, list):
        raise ValueError(f".github/actions/load-kafka-test-image/action.yml: composite steps are missing")
    _validate_artifact_identity_step(
        consumer_steps,
        consumer_prefix,
        "consumer_artifact_identity",
        "always() && steps.verify.outcome == 'success'",
        "target/kafka-test-image-evidence.json",
        ".github/actions/load-kafka-test-image/action.yml",
    )

    jobs = compose_workflow.get("jobs") if isinstance(compose_workflow, dict) else None
    if not isinstance(jobs, dict):
        raise ValueError(".github/workflows/docker-compose-ci.yml: jobs mapping is missing")
    runtime_jobs_in_workflow = set()
    for job_id, job in jobs.items():
        steps = job.get("steps") if isinstance(job, dict) else None
        if isinstance(steps, list) and any(isinstance(step, dict) and step.get("id") == "runtime-smoke" for step in steps):
            runtime_jobs_in_workflow.add(job_id)
    if runtime_jobs_in_workflow != set(runtime_jobs):
        missing = sorted(set(runtime_jobs) - runtime_jobs_in_workflow)
        extra = sorted(runtime_jobs_in_workflow - set(runtime_jobs))
        raise ValueError(f".github/workflows/docker-compose-ci.yml: runtime job coverage mismatch; missing={missing}, extra={extra}")

    for job_id in runtime_jobs:
        job = jobs.get(job_id)
        steps = job.get("steps") if isinstance(job, dict) else None
        if not isinstance(steps, list):
            raise ValueError(f".github/workflows/docker-compose-ci.yml::{job_id}: steps are missing")
        _find_exactly_one_step(steps, lambda step: step.get("id") == "runtime-smoke", f"{location}::{job_id}")
        _validate_artifact_identity_step(
            steps,
            runtime_prefix,
            None,
            "always() && steps.runtime-smoke.outcome == 'success'",
            "target/kafka-runtime-consumption-evidence.json",
            f".github/workflows/docker-compose-ci.yml::{job_id}",
        )


def validate_kafka_artifact_contract_from_files() -> None:
    policy_path = ROOT / "scripts" / "security" / "config" / "security-policy.json"
    try:
        policy = json.loads(policy_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(f"{display_path(policy_path)}: unable to read central security policy") from error
    validate_kafka_artifact_contract(
        policy,
        load_unique_yaml(ROOT / ".github" / "actions" / "load-kafka-test-image" / "action.yml"),
        load_unique_yaml(ROOT / ".github" / "workflows" / "docker-compose-ci.yml"),
        load_unique_yaml(ROOT / ".github" / "actions" / "workflow-artifact-identity" / "action.yml"),
    )


def find_actionlint() -> Path | str:
    executable_name = "actionlint.exe" if sys.platform == "win32" else "actionlint"
    bundled = ROOT / "target" / "tools" / f"actionlint-{EXPECTED_ACTIONLINT}" / executable_name
    if bundled.is_file():
        return bundled
    import shutil

    on_path = shutil.which(executable_name)
    if on_path:
        return on_path
    raise ValueError(
        f"Pinned actionlint {EXPECTED_ACTIONLINT} is required; run scripts/ci/install-actionlint.py first"
    )


def validate_all() -> list[str]:
    if yaml.__version__ != EXPECTED_PYYAML:
        raise ValueError(f"Pinned PyYAML {EXPECTED_PYYAML} is required; found {yaml.__version__}")
    workflow_paths = sorted((ROOT / ".github" / "workflows").glob("*.yml"))
    workflow_paths += sorted((ROOT / ".github" / "workflows").glob("*.yaml"))
    action_paths = sorted((ROOT / ".github" / "actions").rglob("action.yml"))
    action_paths += sorted((ROOT / ".github" / "actions").rglob("action.yaml"))
    if not workflow_paths or not action_paths:
        raise ValueError("Expected at least one workflow and one composite action metadata file")

    for path in workflow_paths:
        document = load_unique_yaml(path)
        if not isinstance(document, dict) or "on" not in document or not isinstance(document.get("jobs"), dict):
            raise ValueError(f"{display_path(path)}: GitHub workflow must contain mapping-valued on and jobs keys")
    for path in action_paths:
        validate_composite_action(path, load_unique_yaml(path))

    validate_kafka_artifact_contract_from_files()

    actionlint = find_actionlint()
    version = subprocess.run([str(actionlint), "--version"], capture_output=True, text=True, check=False)
    version_text = version.stdout + version.stderr
    if version.returncode != 0 or not re.search(rf"\b{re.escape(EXPECTED_ACTIONLINT)}\b", version_text):
        raise ValueError(f"Expected actionlint {EXPECTED_ACTIONLINT}; got {version_text.strip()}")
    result = subprocess.run(
        [str(actionlint), "-color=false", *[str(path) for path in workflow_paths]], cwd=ROOT, check=False
    )
    if result.returncode != 0:
        raise ValueError(f"actionlint reported workflow errors (exit {result.returncode})")
    return [display_path(path) for path in [*workflow_paths, *action_paths]]


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--kafka-artifact-contract"]:
            validate_kafka_artifact_contract_from_files()
            print("Validated run-bound Kafka consumer and Compose runtime artifact identities.")
        elif sys.argv[1:]:
            raise ValueError("Unsupported workflow validation arguments")
        else:
            checked = validate_all()
            print(f"Validated strict YAML, Kafka artifact contract, and pinned actionlint for {len(checked)} workflow/action files.")
    except Exception as error:  # noqa: BLE001 - render a concise preflight failure
        print(f"Workflow preflight failed: {error}", file=sys.stderr)
        raise SystemExit(1) from error
