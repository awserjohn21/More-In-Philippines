# BTCPay Lightning Node Fix — Regtest

The paywall server cannot generate Lightning invoices. BTCPay returns:

```
lightning-node-unavailable: expected 1 macaroon, got 0
```

The store is configured with a custom LND connection (LND runs directly on the host, not in a container):

```
type=lnd-rest;server=https://172.17.0.1:8080/;macaroonfilepath=/srv/lnd/data/chain/bitcoin/regtest/admin.macaroon;certthumbprint=01ff9226084b0c611207c1da65b824d4f845fd18dfd66cdaf79d5d977c501d6a
```

Work through the three checks below in order. Stop at the first one that fixes the 503 error.

---

## Check 1 — Unlock the LND wallet

LND only writes the macaroon file after the wallet is unlocked. This is the most common cause after a restart.

```bash
# Check LND status (run on the server at 192.168.1.158)
lncli --network=regtest getinfo
```

If the output says `wallet locked` or returns an unlock error:

```bash
# Unlock it (enter the wallet password when prompted)
lncli --network=regtest unlock
```

Then skip to **Verification** below.

---

## Check 2 — Confirm the macaroon file exists at the expected path

BTCPay reads the macaroon from this path on the host:

```bash
ls -la /srv/lnd/data/chain/bitcoin/regtest/admin.macaroon
```

- **File exists and is readable** → move to Check 3.
- **No such file or permission denied** → LND hasn't finished initializing, or its data directory is different. Find the actual macaroon path:
  ```bash
  find / -name "admin.macaroon" -path "*/regtest/*" 2>/dev/null
  ```
  If found at a different path, update the BTCPay connection string:
  1. BTCPay UI → **Store → Lightning → BTC → Change connection**
  2. Update `macaroonfilepath=` to the correct path
  3. Save

---

## Check 3 — Update the TLS cert thumbprint

LND regenerates its TLS certificate when its data is reset. If the cert changed, the saved thumbprint no longer matches and BTCPay rejects the connection.

Get the current thumbprint from LND's cert (run on the server at `192.168.1.158`):

```bash
openssl x509 -noout -fingerprint -sha256 \
  -in /root/.lnd/tls.cert | sed 's/://g' | awk -F= '{print tolower($2)}'
```

If LND's `tls.cert` is in a different location, find it first:

```bash
find / -name "tls.cert" -path "*lnd*" 2>/dev/null
```

Compare the output to the thumbprint currently saved in BTCPay:

```
certthumbprint=01ff9226084b0c611207c1da65b824d4f845fd18dfd66cdaf79d5d977c501d6a
```

If they differ, update the connection string in the BTCPay UI:

1. BTCPay → **Store → Lightning → BTC → Change connection**
2. Replace the `certthumbprint=` value with the new one
3. Save

---

## Verification

After any of the above fixes, confirm the node is reachable. Run this from the dev machine:

```bash
source <(grep -E '^(BTCPAY_URL|BTCPAY_API_KEY|BTCPAY_STORE_ID)=' \
  /path/to/teammate-d_DEV/MIL-Online/webrtc/.env)

curl -s -H "Authorization: token $BTCPAY_API_KEY" \
  "$BTCPAY_URL/api/v1/stores/$BTCPAY_STORE_ID/lightning/BTC/info"
```

**Expected (healthy):**
```json
{"publicKey": "02abc...", "blockHeight": 123, "syncedToChain": true, ...}
```

**Still broken:**
```json
{"code": "lightning-node-unavailable", ...}
```

If it's still broken after all three checks, share the output of each command above for further diagnosis.
