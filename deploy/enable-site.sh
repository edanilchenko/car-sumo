#!/bin/sh
# One-time setup for the existing empty, enabled Ubuntu Nginx site.
set -eu
cd "$(dirname "$0")"
site=/etc/nginx/sites-available/carsumo.de
if [ "$(readlink -f /etc/nginx/sites-enabled/carsumo.de)" != "$site" ] || [ ! -f "$site" ]; then
    echo "Check the sites-enabled/carsumo.de symlink first." >&2
    exit 1
fi
curl -fsS http://127.0.0.1:3001/healthz
if [ ! -s "$site" ]; then
    sudo install -o root -g root -m 0644 nginx.conf "$site"
elif ! cmp -s nginx.conf "$site"; then
    echo "The site already has a configuration. Review it before making changes." >&2
    exit 1
fi
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx --redirect -d carsumo.de -d www.carsumo.de
sudo nginx -t
