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

name_pattern='^[A-Za-z0-9][A-Za-z0-9_.-]*$'
local_endpoint() {
  [[ "$1" =~ ^unix:///[A-Za-z0-9._/-]+$ || "$1" =~ ^npipe:////[.]/pipe/[A-Za-z0-9._-]+$ ]]
}

context=$(docker context show) || fail 'Cannot resolve the selected Docker context.'
context=${context%$'\r'}
[[ "$context" =~ $name_pattern ]] || fail 'Docker reported an invalid context name.'
if [[ -n ${DOCKER_CONTEXT:-} && "$context" != "$DOCKER_CONTEXT" ]]; then
  fail 'Docker did not select DOCKER_CONTEXT. Check the conflicting Docker connection settings.'
fi
context_metadata=$(docker context inspect "$context" --format '{{.Name}}|{{.Endpoints.docker.Host}}|{{.Endpoints.docker.SkipTLSVerify}}') ||
  fail "Cannot inspect the selected Docker context $context."
context_metadata=${context_metadata%$'\r'}
IFS='|' read -r context_name context_host context_skip_tls <<<"$context_metadata"
[[ "$context_metadata" == "$context_name|$context_host|false" && "$context_skip_tls" == false &&
  "$context_name" == "$context" ]] && local_endpoint "$context_host" ||
  fail "Docker context $context must identify a local Unix socket or Windows named pipe with verified metadata."
if [[ -z ${DOCKER_CONTEXT:-} && -n ${DOCKER_HOST:-} && "$context_host" != "$DOCKER_HOST" ]]; then
  fail 'DOCKER_HOST does not match the selected Docker context. Use the exact local socket or select a Docker context.'
fi
[[ "$(docker version --format '{{.Server.Os}}/{{.Server.Arch}}')" == linux/amd64 ]] ||
  fail 'The verified builder requires a Linux/amd64 Docker engine.'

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
description=$(docker buildx inspect "$builder") || fail "Cannot inspect registered Buildx builder $builder."
registration=$(awk '
  function record(key) {
    sub(/^[^:]*:[ \t]*/, "")
    sub(/[ \t]+$/, "")
    if ($0 == "" || (key in fields)) invalid = 1
    count++
    fields[key] = $0
  }
  { sub(/\r$/, "") }
  /^Nodes:/ { if (++section != 1 || $0 !~ /^Nodes:[ \t]*$/) invalid = 1; next }
  /^Name:/ { record(section ? "node" : "builder"); next }
  /^Driver:/ { if (section) invalid = 1; record("driver"); next }
  /^Endpoint:/ { if (!section) invalid = 1; record("endpoint"); next }
  /^Driver Options:/ { if (!section) invalid = 1; record("options"); next }
  END {
    if (invalid || section != 1 || count != 5) exit 1
    print fields["builder"]
    print fields["driver"]
    print fields["node"]
    print fields["endpoint"]
    print fields["options"]
  }
' <<<"$description") || fail 'Buildx inspect must identify exactly one builder, one node, and one set of driver options.'
{
  IFS= read -r registered_builder
  IFS= read -r registered_driver
  IFS= read -r registered_node
  IFS= read -r endpoint
  IFS= read -r registered_options
} <<<"$registration"
for value in "$registered_builder" "$registered_driver" "$registered_node"; do
  [[ "$value" =~ $name_pattern ]] || fail 'Buildx inspect returned an invalid builder name, driver, or node name.'
done
[[ "$registered_builder" == "$builder" ]] ||
  fail "Unexpected Buildx builder. Expected $builder, got $registered_builder."
[[ "$registered_driver" == docker-container ]] ||
  fail "Unexpected Buildx driver. Expected docker-container, got $registered_driver."
[[ "$registered_node" == "${builder}0" ]] ||
  fail "Unexpected Buildx node. Expected ${builder}0, got $registered_node."
if ! local_endpoint "$endpoint" && [[ ! "$endpoint" =~ $name_pattern ]]; then
  fail "Buildx node $registered_node reported an invalid or unsupported endpoint."
fi
[[ "$endpoint" == "$context" || "$endpoint" == "$context_host" ]] ||
  fail "Unexpected Buildx endpoint. Expected $context or $context_host, got $endpoint."
image_option='^image="([A-Za-z0-9._:/-]+)"$'
[[ "$registered_options" =~ $image_option ]] ||
  fail 'Buildx Driver Options must contain exactly one complete quoted image option.'
registered_image=${BASH_REMATCH[1]}
[[ "$registered_image" == "$image_ref" ]] ||
  fail "Unexpected Buildx image option. Expected $image_ref, got $registered_image."
if [[ ${FDP_BUILDKIT_DIAGNOSTICS:-} == 1 ]]; then
  printf 'FDP BuildKit registration driver=%s image=%s nodes=1 node=%s endpoint=%s context=%s socket=%s\n' \
    "$registered_driver" "$registered_image" "$registered_node" "$endpoint" "$context" "$context_host" >&2
fi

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
if [[ ${FDP_BUILDKIT_DIAGNOSTICS:-} == 1 ]]; then
  printf 'FDP BuildKit worker uid=1000 executor=oci network=cni process=sandbox\n' >&2
fi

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
