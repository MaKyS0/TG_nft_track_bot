#!/usr/bin/env bash
# Pulls the latest code and rebuilds the app; the database and settings stay.
set -euo pipefail
DIR="${DIR:-/opt/cleaning}"
git -C "$DIR" pull --ff-only
cd "$DIR/deploy"
docker compose up -d --build
docker compose ps
