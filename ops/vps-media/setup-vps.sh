#!/usr/bin/env bash
# Excel Academy video server: one-command setup for a freshly installed
# AlmaLinux 9 (or 8). No control panel, no WordPress, no PHP, no database.
#
#   bash setup-vps.sh          (safe to run again at any time)
#
# Before running: DNS for courses.excelacademyonline.com must point here, and
# your SSH key must be on the server (password login is switched off at the end).
#
#   /srv/excel/uploads   videos and app files (public, read-only to the web)
#   /srv/excel/trash     deleted videos, kept 30 days
#   /srv/excel/backups   nightly database backups, kept 30 days
set -euo pipefail

DOMAIN=courses.excelacademyonline.com
API=https://excel-academy-api-deic.onrender.com
ROOT=/srv/excel
APP=/opt/excel-media
KEYFILE=/etc/excel-media.env
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

step() { printf '\n== %s\n' "$*"; }
stop() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || stop "run this as root"
grep -qE '^PLATFORM_ID="platform:el(8|9)"' /etc/os-release || stop "this needs AlmaLinux 8 or 9"
[ -f "$HERE/media-server.js" ] || stop "media-server.js must be next to this script"
for old in /usr/local/webuzo /usr/local/cpanel /home/exceuapm; do
  if [ -e "$old" ]; then stop "$old exists - this is the OLD server. Reinstall the operating system first."; fi
done

step "1/8 Updates and programs"
dnf -y -q upgrade >/dev/null
dnf -y -q install epel-release >/dev/null
if ! command -v node >/dev/null; then
  dnf -y -q module reset nodejs || true
  dnf -y -q module enable nodejs:22
fi
dnf -y -q install nginx nodejs certbot firewalld dnf-automatic cronie /usr/bin/curl openssl tar file policycoreutils-python-utils >/dev/null

step "2/8 Firewall: only SSH and the website"
systemctl enable -q --now firewalld
for s in ssh http https; do firewall-cmd -q --permanent --add-service=$s; done
firewall-cmd -q --permanent --remove-service=cockpit || true
firewall-cmd -q --reload

step "3/8 Security updates install themselves"
sed -i 's/^apply_updates *=.*/apply_updates = yes/' /etc/dnf/automatic.conf
if grep -q '^reboot *=' /etc/dnf/automatic.conf; then
  sed -i 's/^reboot *=.*/reboot = when-needed/' /etc/dnf/automatic.conf
fi
systemctl enable -q --now dnf-automatic.timer

step "4/8 Folders and the restricted 'media' user"
id media >/dev/null 2>&1 || useradd --system --shell /sbin/nologin --home-dir "$ROOT" --no-create-home media
install -d -m 755 -o root -g root "$ROOT"
install -d -m 755 -o media -g media "$ROOT/uploads"
install -d -m 750 -o media -g media "$ROOT/trash" "$ROOT/trash/.incoming"
install -d -m 700 -o media -g media "$ROOT/backups"
if command -v getenforce >/dev/null && [ "$(getenforce)" != Disabled ]; then
  semanage fcontext -a -t httpd_sys_content_t "$ROOT(/.*)?" 2>/dev/null || semanage fcontext -m -t httpd_sys_content_t "$ROOT(/.*)?"
  restorecon -R "$ROOT"
  setsebool -P httpd_can_network_connect 1
fi

step "5/8 Video service"
install -d -m 755 "$APP"
install -m 644 -o root -g root "$HERE/media-server.js" "$APP/media-server.js"
if [ ! -s "$KEYFILE" ]; then
  (umask 077; printf 'MEDIA_SERVER_KEY=%s\n' "$(openssl rand -hex 32)" > "$KEYFILE")
fi
cat > /etc/systemd/system/excel-media.service <<EOF
[Unit]
Description=Excel Academy video service
After=network-online.target
Wants=network-online.target

[Service]
User=media
Group=media
UMask=0022
Environment=PORT=8787
Environment=UPLOADS=$ROOT/uploads
Environment=TRASH=$ROOT/trash
Environment=TMP_DIR=$ROOT/trash/.incoming
Environment=BACKUP_DIR=$ROOT/backups
Environment=PUBLIC_BASE=https://$DOMAIN/wp-content/uploads
EnvironmentFile=$KEYFILE
ExecStart=/usr/bin/node $APP/media-server.js
Restart=always
RestartSec=3
# May write only inside $ROOT (one path, so files can be moved between folders).
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$ROOT
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true
MemoryMax=512M

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable -q excel-media
systemctl restart excel-media
sleep 2
curl -fsS http://127.0.0.1:8787/health >/dev/null || stop "the video service did not start: journalctl -u excel-media -n 30"

step "6/8 Website address and HTTPS"
CERT=/etc/letsencrypt/live/$DOMAIN
install -d -m 755 /var/www/acme
rm -f /etc/nginx/conf.d/excel-media.conf
cat > /etc/nginx/conf.d/00-excel-http.conf <<EOF
server_tokens off;
server {
    listen 80;
    server_name $DOMAIN;
    location /.well-known/acme-challenge/ { root /var/www/acme; }
    location / { return 301 https://\$host\$request_uri; }
}
EOF
# The domain has an IPv4 address only, and some servers have IPv6 switched off.
sed -i '/^ *listen *\[::\]:/d' /etc/nginx/nginx.conf
nginx -t -q
systemctl enable -q nginx
systemctl restart nginx
if [ ! -s "$CERT/fullchain.pem" ]; then
  certbot certonly -q --webroot -w /var/www/acme -d "$DOMAIN" --agree-tos --register-unsafely-without-email \
    || stop "no HTTPS certificate yet. $DOMAIN must point to this server first. Fix the DNS, wait, then run this again."
fi
install -d -m 755 /etc/letsencrypt/renewal-hooks/deploy
printf '#!/bin/sh\nsystemctl reload nginx\n' > /etc/letsencrypt/renewal-hooks/deploy/nginx.sh
chmod 755 /etc/letsencrypt/renewal-hooks/deploy/nginx.sh
systemctl enable -q --now certbot-renew.timer
cat > /etc/nginx/conf.d/excel-media.conf <<EOF
server {
    listen 443 ssl;
    server_name $DOMAIN;
    ssl_certificate $CERT/fullchain.pem;
    ssl_certificate_key $CERT/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    add_header Strict-Transport-Security "max-age=31536000" always;
    add_header X-Content-Type-Options nosniff always;

    # Files only: nothing on this server ever runs from the uploads folder.
    location ~* ^/wp-content/uploads/(?<file>.+\.(mp4|m4v|mov|webm|jpe?g|png|webp|gif|pdf|docx?|pptx?|xlsx?|mp3))\$ {
        root /;
        try_files $ROOT/uploads/\$file =404;
        limit_except GET { deny all; }
        # The browser version of the app reads pictures from here.
        add_header Access-Control-Allow-Origin "*" always;
        add_header X-Content-Type-Options nosniff always;
        add_header Strict-Transport-Security "max-age=31536000" always;
        sendfile on;
        tcp_nopush on;
    }
    location /media-api/ {
        proxy_pass http://127.0.0.1:8787;
        proxy_set_header Host \$host;
        proxy_request_buffering off;
        proxy_http_version 1.1;
        proxy_read_timeout 600s;
        proxy_send_timeout 600s;
        client_max_body_size 510m;
    }
    location = / { return 302 https://www.excelacademyonline.com/courses; }
    location / { return 404; }
}
EOF
nginx -t -q
systemctl reload nginx

step "7/8 Nightly database backup, and keeping the backend awake"
cat > /usr/local/sbin/excel-backup <<EOF
#!/bin/sh
# Asks the backend to send tonight's database copy to $ROOT/backups.
. $KEYFILE
if curl -fsS -m 600 -X POST -H "X-Backup-Key: \$MEDIA_SERVER_KEY" $API/api/ops/backup >/dev/null; then
  logger -t excel-backup "saved"
else
  logger -t excel-backup -p user.err "FAILED"
  exit 1
fi
EOF
chmod 700 /usr/local/sbin/excel-backup
cat > /etc/cron.d/excel <<EOF
SHELL=/bin/sh
PATH=/usr/sbin:/usr/bin:/sbin:/bin
30 2 * * * root /usr/local/sbin/excel-backup >/dev/null 2>&1
*/10 * * * * root curl -fsS -m 90 -o /dev/null $API/health >/dev/null 2>&1
EOF
chmod 644 /etc/cron.d/excel
systemctl enable -q --now crond

# Pictures and PDFs saved from the old server, if the backup was copied here.
if [ -f "$HERE/excel-small.tar.gz" ]; then
  T="$(mktemp -d)"
  tar -xzf "$HERE/excel-small.tar.gz" -C "$T" --no-same-owner --no-same-permissions --wildcards '*wp-content/uploads/*' || true
  while IFS= read -r -d '' f; do
    case "$(file -b --mime-type "$f")" in image/jpeg|image/png|image/webp|image/gif|application/pdf) ;; *) echo "skipped ${f##*/}"; continue ;; esac
    rel="${f#*wp-content/uploads/}"
    [ -e "$ROOT/uploads/$rel" ] && continue
    runuser -u media -- mkdir -p "$ROOT/uploads/$(dirname "$rel")"
    install -m 644 -o media -g media "$f" "$ROOT/uploads/$rel" && echo "restored $rel"
  done < <(find "$T" -type f -regextype posix-extended -iregex '.*\.(jpe?g|png|webp|gif|pdf)' -print0)
  rm -rf "$T"
fi

step "8/8 SSH: key only, no passwords"
if [ -s /root/.ssh/authorized_keys ] && grep -qE '^(ssh-|ecdsa-)' /root/.ssh/authorized_keys; then
  install -d -m 755 /etc/ssh/sshd_config.d
  # First match wins in sshd, so this file must sort before the others.
  printf 'PermitRootLogin prohibit-password\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nChallengeResponseAuthentication no\n' > /etc/ssh/sshd_config.d/00-excel.conf
  grep -qE '^\s*Include\s+/etc/ssh/sshd_config.d/\*\.conf' /etc/ssh/sshd_config || sed -i '1i Include /etc/ssh/sshd_config.d/*.conf' /etc/ssh/sshd_config
  sshd -t && systemctl reload sshd
  echo "Password login is off."
else
  echo "WARNING: no SSH key found, so password login is still ON. Add your key, then run this again."
fi

step "CHECK"
curl -fsS "https://$DOMAIN/media-api/health" && echo "  <- video server is working"
df -h --output=size,avail "$ROOT"
cat <<EOF

ALL DONE. One thing left: Render needs this server's new key.
  1. See it with:   cat $KEYFILE
  2. In Render, open excel-academy-api, Environment, MEDIA_SERVER_KEY, and
     paste only the part after the = sign. Never send it in a chat.
  3. When Render has restarted, test the backup:  excel-backup && ls -lh $ROOT/backups
EOF
