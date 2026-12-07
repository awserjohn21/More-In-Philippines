#!/usr/bin/env bash
# Writes dev-1's health for the deploy monitor's Host tab: load, memory, disks,
# temperatures and the state of the services it watches. Run every 10 s by
# deploymon-host.timer as autodeploy; the monitor container mounts the folder
# read-only, so it needs no access to systemd or the host's /proc. The file is
# replaced whole (write, then rename), so the monitor never reads half of one.
set -euo pipefail

out=${HOST_SNAPSHOT:-/var/lib/deploymon/host/host.json}
# The units the Host tab lists. Globs pick up every Actions runner.
patterns=(docker.service containerd.service ssh.service ssh-tls.service 'postgresql@*.service' ufw.service
  'actions.runner.*.service' autodeploy.timer autodeploy.service ci-docker-prune.timer ci-docker-prune.service
  autodeploy-manual.path deploymon-ci.path deploymon-host.timer)

mapfile -t units < <(systemctl list-units --all --plain --no-legend --full "${patterns[@]}" | awk '{print $1}')

unit_json() {
  [ ${#units[@]} -eq 0 ] && { echo '[]'; return; }
  # A timer's next run comes from list-timers: systemctl show prints it as local text,
  # not as --timestamp=unix, and leaves it empty for a timer counted from its last run.
  local timers
  timers=$(systemctl list-timers --all -o json 2>/dev/null || echo '[]')
  systemctl show --timestamp=unix \
    -p Id,Description,LoadState,ActiveState,SubState,Result,ActiveEnterTimestamp "${units[@]}" |
    jq -Rn --argjson timers "$timers" '
      ($timers | map({(.unit): .next}) | add // {}) as $next
      | reduce inputs as $l ([{}]; if $l == "" then . + [{}]
          else .[-1] += {($l | sub("=.*"; "")): ($l | sub("^[^=]*="; ""))} end)
      | map(select(length > 0) | if $next[.Id] then .NextElapseUSecRealtime = "@\($next[.Id] / 1000000 | floor)" else . end)'
}

disk_json() {
  df -B1 --output=target,size,used,avail -x tmpfs -x devtmpfs -x overlay -x efivarfs -x vfat -x squashfs |
    tail -n +2 | jq -Rn '[inputs | split(" ") | map(select(. != "")) |
      {mount: .[0], size: (.[1] | tonumber), used: (.[2] | tonumber), avail: (.[3] | tonumber)}]'
}

# Every temperature input lm-sensors reports, as {chip, label, c}; none without sensors.
temp_json() {
  if command -v sensors >/dev/null; then
    sensors -j 2>/dev/null | jq '[to_entries[] | .key as $chip | .value | to_entries[]
      | select(.value | type == "object") | .key as $label | .value | to_entries[]
      | select(.key | test("^temp[0-9]+_input$")) | {chip: $chip, label: $label, c: .value}]' || echo '[]'
  else
    echo '[]'
  fi
}

kb() { awk -v k="$1:" '$1 == k { print $2 * 1024 }' /proc/meminfo; }

tmp=$(mktemp "${out}.XXXXXX")
trap 'rm -f "$tmp"' EXIT
jq -n \
  --argjson at "$(date +%s)" --arg hostname "$(hostname)" --argjson cpus "$(nproc)" \
  --argjson load "$(awk '{printf "[%s,%s,%s]", $1, $2, $3}' /proc/loadavg)" \
  --argjson uptime "$(awk '{printf "%d", $1}' /proc/uptime)" \
  --argjson mem "{\"total\": $(kb MemTotal), \"available\": $(kb MemAvailable), \"cached\": $(kb Cached)}" \
  --argjson swap "{\"total\": $(kb SwapTotal), \"free\": $(kb SwapFree)}" \
  --argjson disks "$(disk_json)" --argjson temps "$(temp_json)" --argjson units "$(unit_json)" \
  '{at: $at, hostname: $hostname, cpus: $cpus, load: $load, uptime_secs: $uptime, mem: $mem, swap: $swap,
    disks: $disks, temps: $temps, units: $units}' >"$tmp"
chmod 0644 "$tmp"
mv -f "$tmp" "$out"
trap - EXIT