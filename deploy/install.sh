#!/usr/bin/env bash
# Installs the app for one company on a fresh Ubuntu/Debian server (run as root):
#
#   curl -fsSL https://raw.githubusercontent.com/MaKyS0/TG_nft_track_bot/claude/magical-clarke-1aww4p/deploy/install.sh | bash -s -- zakaz.example.kz owner@example.kz
#
# Before running: point the domain's A record to this server and open ports 80 and 443.
# Running it again updates the code; data, passwords and settings stay.
set -euo pipefail

DOMAIN="${1:?usage: install.sh <domain> <owner email>}"
EMAIL="${2:?usage: install.sh <domain> <owner email>}"
REPO="${REPO:-https://github.com/MaKyS0/TG_nft_track_bot.git}"
BRANCH="${BRANCH:-claude/magical-clarke-1aww4p}"
DIR="${DIR:-/opt/food}"

if ! command -v docker >/dev/null 2>&1; then
  echo "Installing Docker…"
  apt-get update -y
  apt-get install -y ca-certificates curl git openssl
  curl -fsSL https://get.docker.com | sh
fi
command -v git >/dev/null 2>&1 || { apt-get update -y && apt-get install -y git; }

if [ -d "$DIR/.git" ]; then
  echo "Updating the code in $DIR…"
  git -C "$DIR" pull --ff-only
else
  git clone --depth 1 --branch "$BRANCH" "$REPO" "$DIR"
fi

cd "$DIR/deploy"
FIRST_RUN=0
if [ ! -f .env ]; then
  FIRST_RUN=1
  ADMIN_PASSWORD="$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 16)"
  umask 077
  cat > .env <<EOF
DOMAIN=$DOMAIN
DB_PASSWORD=$(openssl rand -hex 24)
ADMIN_EMAIL=$EMAIL
ADMIN_PASSWORD=$ADMIN_PASSWORD
EOF
fi
mkdir -p backups

docker compose up -d --build

echo "Waiting for the app…"
for _ in $(seq 1 60); do
  if docker compose exec -T app wget -qO- http://127.0.0.1:8787/api/health >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

echo
echo "Ready."
echo "  Customers:  https://$DOMAIN/"
echo "  Cabinet:    https://$DOMAIN/admin/"
if [ "$FIRST_RUN" = 1 ]; then
  echo "  Login:      $EMAIL"
  echo "  Password:   $ADMIN_PASSWORD   (change it in Settings after the first login)"
fi
echo "  Backups:    $DIR/deploy/backups (daily, last 14 days)"
