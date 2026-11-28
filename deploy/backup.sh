#!/usr/bin/env bash
set -euo pipefail
umask 077

cd /var/lib/ucloud-one-campaign
backup="backups/campaign-$(date -u +%F-%H%M%S).sql.gz"
trap 'rm -f "${backup}.tmp"' EXIT
database=$(sed -n 's/^MYSQL_DATABASE=//p' /etc/ucloud-one-campaign/app.env)
[[ $database =~ ^[a-zA-Z0-9_]+$ ]]
timeout 300s mysqldump --defaults-extra-file=/etc/ucloud-one-campaign/mysql-backup.cnf --protocol=TCP \
  --single-transaction --quick --no-tablespaces --skip-triggers --set-gtid-purged=OFF \
  --column-statistics=0 "$database" | gzip -c >"${backup}.tmp"
gzip -t "${backup}.tmp"
mv "${backup}.tmp" "$backup"
find backups -maxdepth 1 -type f -name 'campaign-*.sql.gz' -mtime +13 -delete
