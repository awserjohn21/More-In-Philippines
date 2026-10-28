# BTCPay URL Validation: Findings & Setup Guide

## Summary

Payment forwarding to lawyer 139 started failing with:

```
Rejected lawyer BTCPay URL for lawyer 139: URL resolves to a private, loopback, or link-local address
```

This is not a regression or misconfiguration on the lawyer's side that changed recently — it's a new server-side check. On **2026-08-11**, commit `708a80b4` ("feat: validate auth on a shared url") added an SSRF (Server-Side Request Forgery) guard to the paywall-server that rejects any lawyer-supplied `btcpay_url` resolving to a private, loopback, or link-local IP address. Before that commit, no such check existed, so a URL like this would have been silently accepted and only failed later (or not at all, if something happened to be reachable). Lawyer 139's stored `btcpay_url` points at a private/local address, so it is now correctly rejected.

## Root cause

**File:** `webrtc/src-rust/paywall/src/services/btcpay.rs:23-74`

```rust
pub async fn validate_public_http_url(url: &str) -> Result<(), String> {
    let parsed = url::Url::parse(url).map_err(|e| format!("Invalid URL: {}", e))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("URL scheme must be http or https".to_string());
    }

    let host = parsed.host_str().ok_or("URL has no host".to_string())?;
    let port = parsed.port_or_known_default().unwrap_or(443);

    let ips: Vec<IpAddr> = if let Ok(ip) = host.parse::<IpAddr>() {
        vec![ip]
    } else {
        tokio::net::lookup_host((host, port))
            .await
            .map_err(|e| format!("Could not resolve host '{}': {}", host, e))?
            .map(|addr| addr.ip())
            .collect::<Vec<IpAddr>>()
    };

    if ips.iter().any(|ip| is_disallowed_ip(*ip)) {
        return Err("URL resolves to a private, loopback, or link-local address".to_string());
    }
    Ok(())
}

fn is_disallowed_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_private() || v4.is_loopback() || v4.is_link_local()
                || v4.is_unspecified() || v4.is_broadcast()
        }
        IpAddr::V6(v6) => {
            v6.is_loopback() || v6.is_unspecified()
                || (v6.segments()[0] & 0xfe00) == 0xfc00 // fc00::/7 (unique local)
                || (v6.segments()[0] & 0xffc0) == 0xfe80 // fe80::/10 (link-local)
        }
    }
}
```

It's both an IP-literal check **and** a real DNS resolution check — a hostname that *looks* public but resolves to a private IP is caught too (DNS-rebinding protection).

**Call sites** (every place a lawyer-supplied URL is used to make an outbound request):
- `webrtc/src-rust/paywall/src/handlers/btcpay_onchain.rs:64-73` — `lawyer_btcpay_client()`, used by the actual payment-forwarding flow (`generate_onchain_payment`). This is what produced the log line above.
- `webrtc/src-rust/paywall/src/handlers/btcpay_onchain.rs:456-495` — `probe_btcpay`, the "test connection" endpoint the frontend Wallet settings page calls.
- `webrtc/src-rust/paywall/src/services/btcpay.rs:1100, 1142, 1268` — LNURL pay endpoint, LNURL callback URL, and a `verify_url`, all lawyer-configurable.

**Storage:** `users.btcpay_url` (`webrtc/src-rust/src/components/structs/database.rs:264`) is a plain-text column. The write path (`webrtc/src-rust/src/components/database/database_admin.rs:150-170`) only checks that the value starts with `http://` or `https://` — **no SSRF check happens at save time**, only later when the URL is actually used. This means a lawyer can save a private URL without any error and only discover the problem when a client tries to pay.

**Git provenance:**
```
commit 708a80b414b1f5a9650b4c057e81aca6a5c3600e
Author: teammate-e <angelamaeteammate-a@gmail.com>
Date:   Tue Aug 11 15:23:59 2026 +0800
feat: validate auth on a shared url
```
Present on `main` and merged into `teammate-a-dev`, `teammate-f-dev`, `teammate-d-dev`, `UI/UX-Rework`. No allow-list, dev-mode bypass, or env var currently exists to relax it — it runs unconditionally everywhere.

## Why the restriction exists (the risk)

The paywall-server is a **trusted internal machine** — it runs inside your infrastructure with network reach that an external party (including a lawyer account, which could be malicious or compromised) doesn't have directly. When it takes a lawyer-supplied URL and makes an outbound HTTP request to it, that trust boundary is what an attacker exploits. This class of vulnerability is called **SSRF (Server-Side Request Forgery)**.

Without the guard, a malicious `btcpay_url` could point at:

- **Cloud metadata endpoints** (`169.254.169.254` on AWS/GCP/Azure) — a single request can return temporary IAM credentials for whatever role your server instance runs as. This is one of the most common real-world SSRF-to-full-compromise chains.
- **Internal-only services** (a database, cache, or admin panel on a private IP) that trust requests from inside the network and have no separate auth layer, because they were never designed to be reachable from outside.
- **The backend talking to itself** (`127.0.0.1:<port>`), potentially reaching routes not meant to be externally triggerable.
- **Internal network scanning** — probing IP/port combinations and reading back connection success/failure/timing to map out what's running inside your network.

**Why rate-limiting isn't a substitute:** the worst SSRF outcomes need only **one** successful request. A single hit on the metadata endpoint already leaks credentials; a single `POST` to an internal admin route can already trigger a state change. Slowing down request #2 doesn't undo what request #1 already did. Rate-limiting is a reasonable complement (e.g., to slow down abuse of the `probe_btcpay` "test connection" button) but cannot replace blocking the request from reaching private address space in the first place.

## Immediate fix for lawyer 139

No code change needed. Their `btcpay_url` must point at an address reachable from the public internet — not `localhost`, not a `192.168.x.x`/`10.x.x.x`/`172.16-31.x.x` LAN address, not a loopback or link-local address. Ask them to update it in their Wallet/profile settings to their BTCPay instance's actual public IP (or domain).

## Solution options going forward

**(a) Require BTCPay to be publicly reachable — already the real requirement.** This isn't a new restriction, functionally: if a lawyer's BTCPay instance sits only on a private network, the paywall-server could never have reached it to forward a payment anyway, guard or not — it would just fail with a connection timeout instead of a clear rejection. The guard converts a slow, confusing failure into an immediate, clear one. **A bare public IP address is sufficient — no domain name is required** (see setup guide below).

**(b) For local dev/CI only — an explicit, env-gated allow-list (implemented).** `BTCPAY_SSRF_ALLOW_HOSTS` (comma-separated hostnames/bare IPs, documented in `webrtc/.env.example`) is now read fresh on every call to `validate_public_http_url` (`webrtc/src-rust/paywall/src/services/btcpay.rs`). Any host listed there — matched case-insensitively against the URL's host string, before DNS resolution — bypasses the private/loopback/link-local check entirely, and a `tracing::warn!` is logged each time this happens so a bypass is always auditable. **This must never be set in production** — leave it unset/empty in real deployments; only populate it in `.env`/`.env.test`/dev compose files for a docker-compose BTCPay container, `localhost`, or a specific LAN IP used in local testing.

## Setup guide for lawyers: self-hosting BTCPay on a raw IP (no domain needed)

A domain name is **not required**. The check only cares whether the resolved address is public — a bare IP passes it exactly the same as a domain would.

**VPS path (recommended, works immediately):**
1. Spin up a small VPS (DigitalOcean, AWS Lightsail, Linode, Vultr, etc.) — these come with a public IP by default.
2. Install BTCPay Server using its official Docker-based installer (see BTCPay's own docs for the current install script).
3. Use the VPS's public IP directly as the `btcpay_url`, e.g. `https://203.0.113.5:PORT` — no domain purchase needed.

**Home-hosting path (works, with caveats):**
1. Requires port-forwarding on the home router, and using the router's public WAN IP (not the internal `192.168.x.x` address) as `btcpay_url`.
2. **CGNAT caveat:** some ISPs (common on mobile connections and some cable providers) use Carrier-Grade NAT, meaning the customer never actually gets a true public IP at all. In that case self-hosting at home isn't possible regardless of this guard — it's an ISP-level limitation, not something MoreInLaw - Online imposes.
3. A residential IP can also change over time (dynamic IP) — see hardening notes below.

**Domain name:** entirely optional. It's a convenience for a stable, memorable address and easier TLS certificate issuance (e.g., via Let's Encrypt), not a functional requirement.

## Securing a raw-IP BTCPay deployment

- **Use TLS even without a domain.** A reverse proxy (Caddy, nginx) with a self-signed certificate or an IP-SAN certificate keeps the BTCPay API key from being sent in plaintext over the public internet.
- **Firewall aggressively.** Only expose the BTCPay port(s) actually needed for the API; block public access to Postgres, Redis, and any admin-only ports entirely.
- **Scope and rotate the API key.** MoreInLaw - Online already stores it encrypted at rest (`btcpay_api_key_enc`) — lawyers should still use a key scoped to only the permissions BTCPay's API needs, and rotate it if ever exposed.
- **Keep everything patched.** BTCPay Server itself and the host OS should be kept up to date; enable `fail2ban` (or equivalent) on SSH to blunt brute-force attempts.
- **Isolate the admin UI.** Restrict BTCPay's web admin panel to an allow-listed IP or a VPN, separate from the payment API port MoreInLaw - Online actually calls — the admin UI shouldn't be open to the whole internet.
- **Prefer a stable IP.** A static public IP (VPS default, or a dynamic-DNS-updated setup for home hosting) avoids the stored `btcpay_url` silently going stale when a residential IP changes.
