#!/usr/bin/env bash
# Stops the local stack and removes its containers, network and volumes (only this compose project).
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
docker compose down -v --remove-orphans
