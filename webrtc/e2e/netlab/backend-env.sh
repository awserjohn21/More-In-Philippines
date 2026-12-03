# Source this before `npm run dev` to put the dev servers in network-lab mode:
#   source e2e/netlab/backend-env.sh && npm run dev
# Plain HTTP behind the lab's Caddy, as production runs behind its own, and TURN pointed at the
# lab relay. While these are set, the usual https://localhost:5173 page cannot log in; open a new
# terminal without them to go back.
_netlab_env="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/.netlab.env"
if [ ! -f "$_netlab_env" ]; then
	echo "Run bash e2e/netlab/up.sh once first: it creates the lab's TURN secret." >&2
	return 1 2>/dev/null || exit 1
fi
export USE_HTTPS=false
export API_URL=http://localhost:6969
export TURN_SHARED_SECRET="$(sed -n 's/^NETLAB_TURN_SECRET=//p' "$_netlab_env")"
export TURN_URIS="turn:203.0.113.20:3478?transport=udp,turn:203.0.113.20:3478?transport=tcp,turns:turn.lab.test:443?transport=tcp"
export CORS_ALLOWED_ORIGINS="https://app.lab.test,https://localhost:5173"
unset _netlab_env
