#!/usr/bin/env bash
set -euo pipefail

if (($# == 0)); then
  printf 'Usage: %s <command> [arguments...]\n' "$0" >&2
  exit 2
fi

fail() {
  printf 'FDP BuildKit: %s\n' "$1" >&2
  exit 1
}

[[ "$(docker version --format '{{.Server.Os}}/{{.Server.Arch}}')" == linux/amd64 ]] ||
  fail 'The verified builder requires a Linux/amd64 Docker engine.'
context=$(docker context show)

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
selector=(node "$root/scripts/security/toolchain/build-hardened-buildkit.mjs" select)
if [[ -n ${FDP_BUILDKIT_ARTIFACT_DIRECTORY:-} ]]; then
  selector+=("$FDP_BUILDKIT_ARTIFACT_DIRECTORY")
fi
selected=$("${selector[@]}")
read -r manifest_id config_id image_id source_ref <<<"$selected"
[[ "$manifest_id" =~ ^sha256:[0-9a-f]{64}$ && "$config_id" =~ ^sha256:[0-9a-f]{64}$ ]] ||
  fail 'The verified BuildKit metadata does not contain valid OCI identities.'
[[ "$image_id" == "$manifest_id" || "$image_id" == "$config_id" ]] ||
  fail 'The local image does not match the verified BuildKit image.'

manifest_digest=${manifest_id#sha256:}
image_ref="127.0.0.1:1/fdp-local/buildkit:fdp-$manifest_digest"
builder="fdp-buildkit-${manifest_digest:0:12}"
container="buildx_buildkit_${builder}0"
if ! docker image inspect "$image_ref" >/dev/null 2>&1; then
  [[ "$(docker image inspect --format '{{.Id}} {{.Os}}/{{.Architecture}}' "$source_ref")" == "$image_id linux/amd64" ]] ||
    fail 'The selected BuildKit image moved before it could be tagged.'
  docker image tag "$image_id" "$image_ref"
fi
[[ "$(docker image inspect --format '{{.Id}} {{.Os}}/{{.Architecture}}' "$image_ref")" == "$image_id linux/amd64" ]] ||
  fail 'The local image does not match the verified BuildKit image.'

if ! docker buildx inspect "$builder" >/dev/null 2>&1; then
  # A concurrent local startup may have registered the same builder.
  docker buildx create --name "$builder" --driver docker-container \
    --driver-opt "image=$image_ref" --buildkitd-flags '--oci-worker-net=bridge' "$context" >&2 ||
    docker buildx inspect "$builder" >/dev/null
fi
description=$(docker buildx inspect "$builder")
endpoint=$(awk '$1 == "Endpoint:" {print $2}' <<<"$description")
grep -Eq '^Driver:[[:space:]]+docker-container[[:space:]]*$' <<<"$description" &&
  grep -Fq "image=\"$image_ref\"" <<<"$description" &&
  [[ "$endpoint" == "$context" ]] || fail 'The registered builder has a different image, driver, or Docker context.'

if existing=$(docker container inspect --format '{{.Image}} {{.Config.Image}}' "$container" 2>/dev/null); then
  [[ "$existing" == "$image_id $image_ref" ]] ||
    fail 'The existing builder container does not match the reviewed image.'
fi
docker buildx inspect "$builder" --bootstrap >/dev/null
running=$(docker container inspect --format '{{.Image}} {{.State.Running}} {{.Config.Image}}' "$container")
[[ "$running" == "$image_id true $image_ref" ]] ||
  fail 'The running builder image does not match the reviewed image.'
[[ "$(docker container inspect --format '{{.Config.User}}' "$container")" == '1000:1000' &&
  "$(docker exec "$container" id -u)" == 1000 ]] ||
  fail 'The running builder is not using the reviewed rootless user.'
worker=$(docker exec "$container" buildctl debug workers --verbose)
grep -Eq 'buildkit\.worker\.executor:[[:space:]]+oci[[:space:]]*$' <<<"$worker" &&
  grep -Eq 'buildkit\.worker\.network:[[:space:]]+cni[[:space:]]*$' <<<"$worker" ||
  fail 'The running builder does not provide the verified OCI worker with CNI.'
grep -Eq 'buildkit\.worker\.oci\.process-mode:[[:space:]]+sandbox[[:space:]]*$' <<<"$worker" ||
  fail 'The running builder does not provide the verified OCI process sandbox.'

printf 'FDP BuildKit %s (%s)\n' "$builder" "$image_id" >&2
export BUILDX_BUILDER="$builder"

# The Makefile and Windows entry point use this exact Compose command shape.
# Build explicitly with the selected builder, then start from those local images.
command=("$@")
count=${#command[@]}
if ((count >= 5)) && [[ "${command[0]}" == docker && "${command[1]}" == compose
  && "${command[count-3]}" == up && "${command[count-2]}" == --build && "${command[count-1]}" == -d ]]; then
  compose=("${command[@]:0:count-3}")
  "${compose[@]}" build --builder "$builder"
  exec "${compose[@]}" up --no-build -d
fi
exec "$@"
