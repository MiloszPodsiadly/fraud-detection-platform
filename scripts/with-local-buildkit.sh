#!/usr/bin/env bash
set -euo pipefail

if (($# == 0)); then
  printf 'Usage: %s <command> [arguments...]\n' "$0" >&2
  exit 2
fi

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
# The reviewed Docker archive has a manifest ID on the containerd store and a config ID on the classic store.
manifest_id=sha256:7a6c5bc9134c70b691983ab7962663c9643d5d9250f3f1cb8619b2ab970b67f1
config_id=sha256:5e4e22a42da02f17e8e809b48d56da22acc91cd1d3525873023e0618435898d6
archive_sha256=753b198988ea3c78bafa5e58051060b8514e5f388e0b16c97a3d2be5fd57aa90
manifest_digest=${manifest_id#sha256:}
image_ref="127.0.0.1:1/fdp-local/buildkit:fdp-$manifest_digest"
builder="fdp-buildkit-${manifest_digest:0:12}"
container="buildx_buildkit_${builder}0"
archive=${FDP_BUILDKIT_ARCHIVE:-"$root/target/fdp157-buildkit-remediation/archive-runtime-busybox-builder.tar"}

fail() {
  printf 'FDP BuildKit: %s\n' "$1" >&2
  exit 1
}

[[ "$(docker version --format '{{.Server.Os}}/{{.Server.Arch}}')" == linux/amd64 ]] ||
  fail 'The verified builder requires a Linux/amd64 Docker engine.'
context=$(docker context show)

inspect_image() {
  docker image inspect --format '{{.Id}} {{.Os}}/{{.Architecture}}' "$image_ref"
}

if ! image=$(inspect_image 2>/dev/null); then
  [[ -f "$archive" && -r "$archive" ]] ||
    fail 'Verified BuildKit archive is missing. Set FDP_BUILDKIT_ARCHIVE to the reviewed Docker archive.'
  digest=$(node --input-type=module -e '
    import { createHash } from "node:crypto";
    import { createReadStream } from "node:fs";
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(process.argv[1])) hash.update(chunk);
    console.log(hash.digest("hex"));
  ' -- "$archive")
  [[ "$digest" == "$archive_sha256" ]] || fail 'The BuildKit archive SHA-256 does not match the reviewed archive.'
  docker load --input "$archive" >&2
  image=$(inspect_image)
fi

case "$image" in
  "$manifest_id linux/amd64"|"$config_id linux/amd64") image_id=${image%% *} ;;
  *) fail 'The local image does not match the reviewed BuildKit image.' ;;
esac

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
worker=$(docker exec "$container" buildctl debug workers --verbose)
grep -Eq 'buildkit\.worker\.executor:[[:space:]]+oci[[:space:]]*$' <<<"$worker" &&
  grep -Eq 'buildkit\.worker\.network:[[:space:]]+cni[[:space:]]*$' <<<"$worker" ||
  fail 'The running builder does not provide the verified OCI worker with CNI.'

printf 'FDP BuildKit %s (%s)\n' "$builder" "$image_id" >&2
export BUILDX_BUILDER="$builder"
exec "$@"
