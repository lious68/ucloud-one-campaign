#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 3 || $EUID != 0 ]]; then
  echo "Usage: sudo bash deploy/install.sh <env-file> <domain> <public-ip>" >&2
  exit 1
fi
env_file=$(realpath "$1")
domain=$2
public_ip=$3
source_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
config_dir=/etc/ucloud-one-campaign
state_dir=/var/lib/ucloud-one-campaign
if [[ ! $domain =~ ^[a-z0-9.-]+$ || ! $public_ip =~ ^[0-9]+(\.[0-9]+){3}$ ]] ||
   ! grep -Fxq "PUBLIC_ORIGIN=https://$domain" "$env_file"; then
  echo "Invalid domain, public IP, or PUBLIC_ORIGIN" >&2
  exit 1
fi
site_ip=$(sed -n 's/^CAMPAIGN_IP=//p' "$env_file")
if [[ -n $site_ip && $site_ip != "$public_ip" ]]; then
  echo "CAMPAIGN_IP must match the public IP" >&2
  exit 1
fi
caddy_image=caddy:2.11-alpine

if ! command -v docker >/dev/null || ! command -v sqlite3 >/dev/null; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get -o Acquire::Retries=3 update
  apt-get -o Acquire::Retries=3 install -y docker.io sqlite3
fi
systemctl enable --now docker
install -d -m 0700 "$config_dir" "$state_dir" "$state_dir/backups" "$state_dir/caddy-data" "$state_dir/caddy-config"
install -d -m 0700 -o 1000 -g 1000 "$state_dir/data"
docker build --pull -t ucloud-one-campaign:current "$source_dir"
docker pull "$caddy_image"
install -m 0600 "$env_file" "$config_dir/app.env"
install -m 0700 "$source_dir/deploy/backup.sh" "$config_dir/backup.sh"

cat >/etc/systemd/system/ucloud-one-campaign.service <<'UNIT'
[Unit]
Description=UCloud Global campaign
After=docker.service
Requires=docker.service

[Service]
Restart=always
RestartSec=4s
TimeoutStopSec=35s
ExecStartPre=-/usr/bin/docker rm -f ucloud-one-campaign
ExecStart=/usr/bin/docker run --rm --name ucloud-one-campaign --publish 127.0.0.1:3000:3000 --env-file /etc/ucloud-one-campaign/app.env --mount type=bind,source=/var/lib/ucloud-one-campaign/data,target=/data --read-only --cap-drop ALL --security-opt no-new-privileges ucloud-one-campaign:current
ExecStop=/usr/bin/docker stop -t 20 ucloud-one-campaign

[Install]
WantedBy=multi-user.target
UNIT

cat >/etc/systemd/system/ucloud-one-campaign-backup.service <<'UNIT'
[Unit]
Description=Back up the UCloud Global campaign database
ConditionPathExists=/var/lib/ucloud-one-campaign/data/campaign.sqlite

[Service]
Type=oneshot
UMask=0077
ExecStart=/etc/ucloud-one-campaign/backup.sh
UNIT

cat >/etc/systemd/system/ucloud-one-campaign-backup.timer <<'UNIT'
[Unit]
Description=Daily UCloud Global campaign backup

[Timer]
OnCalendar=daily
Persistent=true

[Install]
WantedBy=timers.target
UNIT

cat >/etc/systemd/system/ucloud-one-campaign-edge.service <<'UNIT'
[Unit]
Description=UCloud Global campaign HTTPS gateway
After=docker.service ucloud-one-campaign.service
Requires=docker.service

[Service]
Restart=always
RestartSec=4s
ExecStartPre=-/usr/bin/docker rm -f ucloud-one-campaign-edge
ExecStart=/usr/bin/docker run --rm --name ucloud-one-campaign-edge --network host --read-only --cap-drop ALL --cap-add NET_BIND_SERVICE --security-opt no-new-privileges --volume /etc/ucloud-one-campaign/Caddyfile:/etc/caddy/Caddyfile:ro --volume /var/lib/ucloud-one-campaign/caddy-data:/data --volume /var/lib/ucloud-one-campaign/caddy-config:/config caddy:2.11-alpine
ExecReload=/usr/bin/docker exec ucloud-one-campaign-edge caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile --force
ExecStop=/usr/bin/docker stop ucloud-one-campaign-edge

[Install]
WantedBy=multi-user.target
UNIT

{
if [[ -n $site_ip ]]; then
  printf '{\n\tdefault_sni %s\n}\n\n' "$site_ip"
fi
cat <<CADDY
$domain {
	reverse_proxy 127.0.0.1:3000 {
		header_up X-Real-IP {remote_host}
	}
}
CADDY

if [[ -n $site_ip ]]; then
cat <<CADDY
$site_ip {
	tls {
		issuer acme https://acme-v02.api.letsencrypt.org/directory {
			profile shortlived
			disable_tlsalpn_challenge
		}
	}
	header X-Robots-Tag "noindex, nofollow"
	reverse_proxy 127.0.0.1:3000 {
		header_up X-Real-IP {remote_host}
	}
}
CADDY
else
cat <<CADDY
http://$public_ip {
	@preview {
		method GET HEAD
		path / /campaign.js /campaign.css /api/campaign /healthz
	}
	handle @preview {
		header X-Robots-Tag "noindex, nofollow"
		reverse_proxy 127.0.0.1:3000 {
			header_up X-Real-IP {remote_host}
			header_down -Strict-Transport-Security
		}
	}
	handle {
		respond "Not available on the preview address" 404
	}
}
CADDY
fi
} >"$config_dir/Caddyfile.new"
docker run --rm --network none -v "$config_dir/Caddyfile.new:/etc/caddy/Caddyfile:ro" \
  "$caddy_image" caddy validate --adapter caddyfile --config /etc/caddy/Caddyfile
mv "$config_dir/Caddyfile.new" "$config_dir/Caddyfile"
systemctl daemon-reload
systemctl enable ucloud-one-campaign ucloud-one-campaign-backup.timer ucloud-one-campaign-edge
systemctl restart ucloud-one-campaign
systemctl start ucloud-one-campaign-backup.timer
if systemctl is-active --quiet caddy.service; then
  systemctl disable --now caddy.service
fi
systemctl restart ucloud-one-campaign-edge
curl --fail --silent --show-error --retry 10 --retry-connrefused --retry-delay 1 http://127.0.0.1:3000/healthz
