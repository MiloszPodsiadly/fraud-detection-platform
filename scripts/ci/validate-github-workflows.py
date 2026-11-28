#!/usr/bin/env python3
"""Strictly parse GitHub workflow/action YAML and validate composite metadata."""

from __future__ import annotations

import copy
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
        checked = validate_all()
        print(f"Validated strict YAML and pinned actionlint for {len(checked)} workflow/action files.")
    except Exception as error:  # noqa: BLE001 - render a concise preflight failure
        print(f"Workflow preflight failed: {error}", file=sys.stderr)
        raise SystemExit(1) from error
