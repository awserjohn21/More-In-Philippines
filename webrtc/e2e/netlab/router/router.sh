#!/bin/sh
# One home's router in the network lab. Usage:
#   router.sh boot                 apply $NETLAB_MODE and $NETLAB_FORWARDS, then sleep forever
#   router.sh mode <nat|strict|udp-blocked|tcp443-only>
#   router.sh impair "<netem args>"   e.g. "delay 150ms 30ms loss 2%"
#   router.sh clear                remove any impairment
set -eu

HOST_IP=203.0.113.1   # the machine running Playwright; the only source allowed to reach the bots

wan_if() { ip -o -4 addr show | awk '$4 ~ /^203\.0\.113\./ {print $2; exit}'; }
lan_if() { ip -o -4 addr show | awk '$4 ~ /^10\.10\./ {print $2; exit}'; }

apply_mode() {
	mode=$1
	WAN=$(wan_if); LAN=$(lan_if)
	iptables -F; iptables -t nat -F
	iptables -P FORWARD DROP

	# Playwright's control connection: host -> router:300x -> bot:3000. Nothing else may enter.
	for f in ${NETLAB_FORWARDS:-}; do
		port=${f%%=*}; bot=${f#*=}
		iptables -t nat -A PREROUTING -i "$WAN" -s "$HOST_IP" -p tcp --dport "$port" -j DNAT --to-destination "$bot:3000"
		iptables -A FORWARD -i "$WAN" -o "$LAN" -s "$HOST_IP" -p tcp -d "$bot" --dport 3000 -j ACCEPT
	done
	iptables -A FORWARD -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT

	# Drop, never answer, anything unsolicited aimed at the router itself, as real home routers
	# do. Accepted, a peer's first hole-punch packet confirms a conntrack entry for its address,
	# MASQUERADE then cannot reuse that public port for the reply flow and picks another, and two
	# normal homes fell back to the relay (measured in mixed-mesh). Dropped before confirmation,
	# no entry is kept.
	iptables -A INPUT -i "$WAN" -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
	iptables -A INPUT -i "$WAN" -j DROP

	case "$mode" in
	nat)
		# Linux keeps the source port when it can, so one socket gets one public port whoever it
		# talks to (endpoint-independent mapping) and conntrack only lets replies back in: the
		# common home router, which STUN hole punching gets through.
		iptables -A FORWARD -i "$LAN" -o "$WAN" -j ACCEPT
		iptables -t nat -A POSTROUTING -o "$WAN" -j MASQUERADE
		;;
	strict)
		# A fresh random public port per destination: the strict corporate / carrier-grade NAT
		# that defeats hole punching and forces the relay.
		iptables -A FORWARD -i "$LAN" -o "$WAN" -j ACCEPT
		iptables -t nat -A POSTROUTING -o "$WAN" -j MASQUERADE --random-fully
		;;
	udp-blocked)
		iptables -A FORWARD -i "$LAN" -o "$WAN" -p udp -j DROP
		iptables -A FORWARD -i "$LAN" -o "$WAN" -j ACCEPT
		iptables -t nat -A POSTROUTING -o "$WAN" -j MASQUERADE
		;;
	tcp443-only)
		iptables -A FORWARD -i "$LAN" -o "$WAN" -p tcp --dport 443 -j ACCEPT
		iptables -t nat -A POSTROUTING -o "$WAN" -j MASQUERADE
		;;
	*)
		echo "unknown mode: $mode" >&2; exit 2 ;;
	esac
	echo "$mode" > /tmp/netlab-mode
}

case "${1:-}" in
boot)
	apply_mode "${NETLAB_MODE:-nat}"
	echo "router ready: $(cat /tmp/netlab-mode)"
	exec sleep infinity
	;;
mode) apply_mode "$2" ;;
impair)
	# netem only shapes what an interface sends, so the internet side carries the home's upload
	# and the home side its download: both together are one bad connection.
	for dev in "$(wan_if)" "$(lan_if)"; do
		tc qdisc del dev "$dev" root 2>/dev/null || true
		# shellcheck disable=SC2086  # the netem arguments are meant to split
		tc qdisc add dev "$dev" root netem $2
	done
	;;
clear)
	for dev in "$(wan_if)" "$(lan_if)"; do tc qdisc del dev "$dev" root 2>/dev/null || true; done
	;;
*) echo "usage: router.sh boot|mode <m>|impair \"<netem>\"|clear" >&2; exit 2 ;;
esac
