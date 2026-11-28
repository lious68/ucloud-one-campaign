#!/usr/bin/env bash
set -euo pipefail
umask 077

cd /var/lib/ucloud-one-campaign
backup="backups/campaign-$(date -u +%F-%H%M%S).sqlite"
trap 'rm -f "${backup}.tmp"' EXIT
sqlite3 data/campaign.sqlite '.timeout 5000' ".backup ${backup}.tmp"
mv "${backup}.tmp" "$backup"
find backups -maxdepth 1 -type f -name 'campaign-*.sqlite' -mtime +13 -delete
