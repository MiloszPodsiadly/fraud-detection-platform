#!/usr/bin/env bash
set -euo pipefail

script_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
workspace="$(git -C "$script_directory/../../.." rev-parse --show-toplevel)"
policy="${workspace}/scripts/security/run-security-gate.mjs"
requirements="${workspace}/scripts/security/config/cyclonedx-bom-requirements.txt"
tool_version="$(node "$policy" policy --get tools.cyclonedxBom)"
wheel_sha256="$(node "$policy" policy --get downloadIntegrity.cyclonedxWheelSha256)"
python_bin="${PYTHON:?PYTHON must point to the isolated SBOM tool environment}"
tool_dir="$(dirname "$python_bin")"
tool_executable="${tool_dir}/cyclonedx-py"
wheelhouse="$(mktemp -d)"
trap 'rm -rf "$wheelhouse"' EXIT

case "$python_bin" in
  /*) ;;
  *) echo "PYTHON must be an absolute path to the isolated SBOM tool environment." >&2; exit 1 ;;
esac
test -f "$requirements"
"$python_bin" -c 'import sys; assert sys.prefix != sys.base_prefix, "PYTHON must run inside an isolated virtual environment"'

"$python_bin" -m pip download \
  --only-binary=:all: \
  --no-input \
  --require-hashes \
  --dest "$wheelhouse" \
  --requirement "$requirements"

wheel_name="cyclonedx_bom-${tool_version}-py3-none-any.whl"
wheel_path="${wheelhouse}/${wheel_name}"
test -f "$wheel_path"
printf '%s  %s\n' "$wheel_sha256" "$wheel_path" | sha256sum --check --status

"$python_bin" -m pip install \
  --only-binary=:all: \
  --no-input \
  --no-index \
  --find-links "$wheelhouse" \
  --require-hashes \
  --requirement "$requirements"

test -x "$tool_executable"
CYCLONEDX_BOM_VERSION="$tool_version" "$python_bin" -c 'import importlib.metadata, os; actual = importlib.metadata.version("cyclonedx-bom"); expected = os.environ["CYCLONEDX_BOM_VERSION"]; assert actual == expected, f"expected cyclonedx-bom {expected}, found {actual}"'
printf 'Installed CycloneDX BOM %s in the isolated SBOM tool environment; verified PyPI wheel SHA-256 %s.\n' \
  "$tool_version" "$wheel_sha256"
