#!/usr/bin/env bash
set -euo pipefail

script_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
workspace="$(git -C "$script_directory/../../.." rev-parse --show-toplevel)"
bootstrap_python="${PIP_BOOTSTRAP_PYTHON:-${PYTHON:-python}}"
target_venv="${TOOLCHAIN_TARGET_VENV:?TOOLCHAIN_TARGET_VENV must name the CycloneDX virtual environment path}"

case "$target_venv" in
  /*) ;;
  *) echo "TOOLCHAIN_TARGET_VENV must be an absolute path." >&2; exit 1 ;;
esac

export RUNNER_TEMP="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
export PYTHON_TOOLCHAIN_KIND=cyclonedx-bom
export TOOLCHAIN_TARGET_VENV="$target_venv"
export PIP_BOOTSTRAP_PYTHON="$bootstrap_python"
exec node "$workspace/scripts/security/sbom/install-pinned-python-toolchain.mjs"
