#!/usr/bin/env bash
# Updates the server on the QNAP to the newest image, the same as Recreate then
# Update in Container Station. Needs the "qnap" host in ~/.ssh/config with a key
# the NAS accepts. See "Updating" in docs/nas-setup.md.
set -euo pipefail

want=$(node -p "require('./package.json').version")

ssh -o BatchMode=yes qnap "
  set -e
  D=/share/CACHEDEV1_DATA/.qpkg/container-station/bin/docker
  cd /share/CACHEDEV1_DATA/Container/container-station-data/application/plex-media-tracker
  \$D compose -p plex-media-tracker pull app
  \$D compose -p plex-media-tracker up -d app
"

# The image carries its version as a label, so this reads what is actually running.
for _ in $(seq 1 24); do
  got=$(ssh -o BatchMode=yes qnap \
    "/share/CACHEDEV1_DATA/.qpkg/container-station/bin/docker inspect plex-media-tracker \
      --format '{{index .Config.Labels \"org.opencontainers.image.version\"}} {{.State.Health.Status}}'")
  if [ "$got" = "$want healthy" ]; then
    echo "The NAS is running $want."
    exit 0
  fi
  sleep 5
done
echo "The NAS reports '$got', expected '$want healthy'." >&2
exit 1
