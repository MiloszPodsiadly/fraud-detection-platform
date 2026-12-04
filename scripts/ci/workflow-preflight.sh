#!/usr/bin/env bash
set -euo pipefail

python -m pip install --require-hashes --no-deps -r scripts/ci/workflow-validation-requirements.txt
python scripts/ci/install-actionlint.py
python scripts/ci/test_validate_github_workflows.py
python scripts/ci/validate-github-workflows.py
node scripts/compare-ci-jobs.mjs
