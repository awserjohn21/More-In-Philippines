#!/usr/bin/env bash
# Installs the deploy monitor's host snapshot on dev-1: host-snapshot.sh, its
# service and 10 s timer, and the folder the monitor mounts read-only. Run as
# root from a copy of webrtc/scripts/deploy: sudo ./install-deploymon-host.sh
# Safe to run again; it replaces the files and restarts the timer.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" -eq 0 ] || { echo "run with sudo" >&2; exit 1; }
command -v jq >/dev/null || { echo "jq is missing: apt install jq" >&2; exit 1; }

install -d -o autodeploy -g autodeploy -m 0755 /var/lib/deploymon/host
install -o autodeploy -g autodeploy -m 0755 "$here/host-snapshot.sh" /home/autodeploy/deploy/host-snapshot.sh
install -o root -g root -m 0644 "$here/systemd/deploymon-host.service" "$here/systemd/deploymon-host.timer" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now deploymon-host.timer
systemctl start deploymon-host.service
jq '{at, hostname, units: (.units | length), disks: [.disks[].mount], temps: (.temps | length)}' /var/lib/deploymon/host/host.json
