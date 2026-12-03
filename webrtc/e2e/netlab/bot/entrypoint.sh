#!/bin/sh
# A lab participant's machine: route everything through its home router, trust the lab's
# certificate authority, then wait for Playwright to drive its Chrome.
set -eu

# The home network is `internal`, so Docker gives it no way out; the router is the only one.
ip route replace default via "$NETLAB_GATEWAY"

# Chrome checks the TURN server's TLS certificate against the system NSS store, which Playwright's
# ignoreHTTPSErrors does not reach, so the lab CA has to be trusted here for turns: to work.
mkdir -p "$HOME/.pki/nssdb"
certutil -d "sql:$HOME/.pki/nssdb" -N --empty-password 2>/dev/null || true
certutil -d "sql:$HOME/.pki/nssdb" -A -t "C,," -n netlab-ca -i /lab/rootCA.pem

exec node /bot/bot-server.mjs
