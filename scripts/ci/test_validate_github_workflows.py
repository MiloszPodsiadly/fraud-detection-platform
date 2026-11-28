#!/usr/bin/env python3
"""Negative and semantic controls for the strict GitHub YAML loader."""

from __future__ import annotations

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


if __name__ == "__main__":
    unittest.main()
