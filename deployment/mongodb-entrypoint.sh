#!/usr/bin/env bash
set -Eeuo pipefail

# This Compose topology is a single-member development replica set. Its internal
# keyfile is ephemeral and is regenerated on container creation; do not reuse
# this entrypoint for a multi-member or production replica set.
keyfile=/tmp/mongodb-replica-set-key
umask 077
head -c 756 /dev/urandom | base64 > "$keyfile"
chmod 0400 "$keyfile"

exec /usr/local/bin/docker-entrypoint mongod \
  --replSet rs0 \
  --keyFile "$keyfile"
