#!/usr/bin/env bash
set -euo pipefail

work=${1:?Specify the BuildKit smoke evidence directory}
builder=${BUILDX_BUILDER:?The verified BuildKit must be selected}
mkdir -p "$work/context"
printf 'fdp-buildkit-smoke\n' > "$work/context/marker.txt"
cat > "$work/context/Dockerfile" <<'DOCKERFILE'
# syntax=docker/dockerfile:1.29@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
FROM alpine:3.24.4@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf AS probe
RUN --mount=type=bind,source=marker.txt,target=/marker,readonly \
    --mount=type=cache,target=/run/cache \
    grep -Fx fdp-buildkit-smoke /marker \
    && wget --timeout=15 -q -O /run/cache/download https://dl-cdn.alpinelinux.org/alpine/v3.24/main/x86_64/APKINDEX.tar.gz \
    && test -s /run/cache/download \
    && cp /marker /verified
RUN --network=none ! grep -Eq '^[^[:space:]]+[[:space:]]+00000000[[:space:]]' /proc/net/route
FROM scratch
COPY --from=probe /verified /
DOCKERFILE

build=(docker buildx build --builder "$builder" --platform linux/amd64 --progress plain --output type=cacheonly)
"${build[@]}" --no-cache "$work/context" 2>&1 | tee "$work/cold-build.log"
"${build[@]}" "$work/context" 2>&1 | tee "$work/warm-build.log"
