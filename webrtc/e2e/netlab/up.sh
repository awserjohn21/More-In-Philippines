#!/usr/bin/env bash
# Starts the video-call network lab. See docs/testing/netlab.md.
#   bash e2e/netlab/up.sh                 relay also reachable with TLS on 443 through Caddy
#   bash e2e/netlab/up.sh --no-turn-tls   Caddy without the relay rule: relay on 3478 only, as
#                                         deployments ran before caddy/turn-relay.caddy
#   add --no-build to reuse the last dist-netlab build
#   --no-preflight skips the dev-server check; --preflight-only runs just that check (run.sh uses both)
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
WEBRTC="$(cd "$HERE/../.." && pwd)"
COMPOSE=(docker compose -f "$HERE/docker-compose.netlab.yaml" --env-file "$HERE/.netlab.env")

TURN_TLS=1
BUILD=1
PREFLIGHT=1
for arg in "$@"; do
	case "$arg" in
	--no-turn-tls) TURN_TLS=0 ;;
	--no-build) BUILD=0 ;;
	--no-preflight) PREFLIGHT=0 ;;
	--preflight-only) PREFLIGHT=only ;;
	*) echo "unknown option: $arg" >&2; exit 2 ;;
	esac
done

dev_servers_reachable() {
	local ok=0 svc
	for svc in backend:6969 peerjs:9000 yjs:1234; do
		# Any HTTP answer will do, a 404 included; TLS or silence means the dev servers are not in
		# lab mode. wget exits non-zero on a 404, so its status must not decide (pipefail would).
		local answer
		answer=$(docker exec netlab-caddy wget -q -S -O /dev/null -T 3 "http://$svc/" 2>&1 || true)
		if ! grep -q "HTTP/" <<<"$answer"; then
			echo "  NOT reachable over plain HTTP: $svc" >&2
			ok=1
		fi
	done
	return "$ok"
}

if [ "$PREFLIGHT" = only ]; then dev_servers_reachable; exit $?; fi

command -v mkcert >/dev/null || { echo "mkcert is required (it already makes the dev certificates)" >&2; exit 1; }

mkdir -p "$HERE/.certs"
if [ ! -f "$HERE/.certs/app.pem" ]; then
	mkcert -cert-file "$HERE/.certs/app.pem" -key-file "$HERE/.certs/app-key.pem" app.lab.test
	mkcert -cert-file "$HERE/.certs/turn.pem" -key-file "$HERE/.certs/turn-key.pem" turn.lab.test
	# Readable by any container user. Lab-only keys, never used elsewhere.
	chmod 644 "$HERE/.certs/"*-key.pem
fi

if [ ! -f "$HERE/.netlab.env" ]; then
	echo "NETLAB_TURN_SECRET=$(openssl rand -hex 24)" > "$HERE/.netlab.env"
fi
sed -i '/^NETLAB_CAROOT=/d;/^NETLAB_COTURN_EXTRA=/d;/^NETLAB_RELAY_RULE=/d' "$HERE/.netlab.env"
echo "NETLAB_CAROOT=$(mkcert -CAROOT)" >> "$HERE/.netlab.env"
if [ "$TURN_TLS" = 0 ]; then echo "NETLAB_RELAY_RULE=./caddy/no-relay.caddy" >> "$HERE/.netlab.env"; fi

if [ "$BUILD" = 1 ] || [ ! -f "$WEBRTC/dist-netlab/index.html" ]; then
	echo "Building the app as production does (path-only addresses, lab STUN only)..."
	# Same values as the web build in docker-compose.deploy.yaml. VITE_STUN_URLS replaces the
	# public STUN servers: they would report this machine's real public address, not the lab's.
	# Vite also reads the developer's own .env, so every address it may set is overridden here:
	# a LAN VITE_WS_URL_PRESENCE left in once sent the bots' room socket out of the lab.
	(cd "$WEBRTC" && \
		VITE_API_URL=/backend VITE_WS_URL_PRESENCE=/backend VITE_WS_URL_QUILL=/yjs VITE_WS_URL_PEER=/peerjs \
		VITE_PAYWALL_SERVER_URL=/paywall VITE_CHAT_TRANSPORT=mls VITE_ROOM_CHAT_TRANSPORT=mls \
		VITE_APP_VERSION=netlab VITE_STUN_URLS=stun:203.0.113.20:3478 \
		npx vite build --outDir dist-netlab --emptyOutDir --logLevel warn)
	# LAN addresses only: api.ts's localhost fallbacks are compiled in whatever the settings say.
	leaked=$(grep -rhoE "(wss?|https?)://(192\.168\.[0-9.]+|10\.[0-9.]+|172\.(1[6-9]|2[0-9]|3[01])\.[0-9.]+)(:[0-9]+)?" "$WEBRTC/dist-netlab" | sort -u || true)
	if [ -n "$leaked" ]; then
		echo "The lab build still points at addresses outside the lab (a VITE_ setting in .env?):" >&2
		echo "$leaked" >&2
		exit 1
	fi
fi

"${COMPOSE[@]}" up -d --build --force-recreate

if [ "$PREFLIGHT" = 1 ]; then
	echo "Checking that the lab can reach this machine's dev servers..."
	if ! dev_servers_reachable; then
		cat >&2 <<-EOF
		The dev servers must run in lab mode. In another terminal:
		  cd $WEBRTC && source e2e/netlab/backend-env.sh && npm run dev
		Or use e2e/netlab/run.sh, which does all of it. If they already run in lab mode, this
		machine's firewall is blocking 10.250.0.1 (the lab's uplink).
		EOF
		exit 1
	fi
fi

for bot in h1a h1b h2a h3a h4a h5a; do
	for _ in $(seq 1 30); do
		docker logs "netlab-bot-$bot" 2>&1 | grep -q "bot ready" && break
		sleep 1
	done
	docker logs "netlab-bot-$bot" 2>&1 | grep -q "bot ready" || { echo "bot $bot did not start:" >&2; docker logs "netlab-bot-$bot" >&2; exit 1; }
done
echo "Lab is up (TURN TLS: $([ "$TURN_TLS" = 1 ] && echo on || echo off))."
