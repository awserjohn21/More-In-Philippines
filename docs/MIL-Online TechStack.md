**AUTODRAFTER**

Resources & Tooling Inventory

*Companion to User Stories & Product Concept, Rev. 6*

*Under Review of Developers by basing on github repo and research*

**Purpose.** A consolidated inventory of the programming tools, libraries, protocols, and services identified for MIL - Online, drawn from the Rev. 6 User Stories & Product Concept document, its Rev. 4 Tech Stack block (same repository, not re-stated in Rev. 6), and the companion Security draft. Status reflects what the documents say as of this compilation, not an independent audit of the repository.

**Source key.** “Rev. 6” \= stated in the Rev. 6 body. “Tech Stack” \= from the Rev. 4 Tech Stack block (same repo). “Security” \= from the companion Security draft, referenced by Rev. 6's Security section. “Open Decision” \= proposed but not yet adopted.

**Repository:** github.com/main-dev-gh/MIL-Online

# **1\. Backend / Core**

| Tool / Tech | Purpose | Status | Source |
| :---- | :---- | :---- | :---- |
| Rust | Backend application language. | In use | Rev. 6 / Tech Stack |
| Actix Web | Web framework / HTTP application server layer. | In use | Security |
| tokio | Async runtime underlying the backend. | In use | Security (stack ref) |
| sqlx | Async database access to PostgreSQL; parameterized queries. | In use | Security (stack ref) |
| reqwest | Outbound HTTP client (backend). | In use | Security (stack ref) |
| PostgreSQL 16 | Canonical datastore; source of truth for lawyer\_time\_slots and the paid-booking commit. | In use | Rev. 6 / Tech Stack |
| pgcrypto | Column-level encryption for the most sensitive fields (encrypted nsec store, affidavits, liveliness artifacts, case descriptions). | Planned / baseline | Security |
| Debian 12 | Host operating system for each Host instance. | In use | Rev. 6 / Security |

# **2\. Identity & Protocol (Nostr Stack)**

| Tool / Tech | Purpose | Status | Source |
| :---- | :---- | :---- | :---- |
| Nostr | Identity layer; npub/nsec keypairs; signed Host directory announcements. | In use | Rev. 6 |
| nostr-tools | Primary Nostr client library. | In use | Rev. 6 / Tech Stack |
| @nostr-dev-kit/ndk (NDK) | Higher-level Nostr development toolkit. | In use | Tech Stack |
| @noble/secp256k1 | Elliptic-curve key/crypto primitives for Nostr keys. | In use | Tech Stack |
| NIP-52 | Calendar events (kinds 31922 date-based, 31923 time-based, 31925 RSVP). Read-only overlay live; reduced-scope write pending. | Partial | Rev. 6 |
| NIP-07 | Browser signer extension; referenced for the optional key self-custody upgrade path. | Roadmap / optional | Security |
| NIP-98 | Signed HTTP request auth (proposed session model in the Security draft). | Proposed | Security |

# **3\. Messaging & Real-Time**

| Tool / Tech | Purpose | Status | Source |
| :---- | :---- | :---- | :---- |
| Marmot protocol | Chat system; Messaging Layer Security (MLS) over Nostr. Repository: marmot-protocol/marmot. Replacing the prior chat implementation. | Under revamp | Rev. 6 |
| MLS (RFC 9420\) | Cryptographic group-messaging layer that Marmot runs on. | Via Marmot | Rev. 6 / Security |
| WebRTC | Peer-to-peer video conferencing transport. | Basic impl | Rev. 6 / Tech Stack |
| Simple-Peer / PeerJS / peer | WebRTC signaling and peer connection helpers. | In use | Tech Stack |
| Quill (+ Quill Delta, quill-cursors, y-quill) | Collaborative rich-text document editor in conference rooms. | Basic impl | Rev. 6 / Tech Stack |
| Yjs / y-websocket / y-websocket-server | CRDT sync backing the collaborative editor. | In use | Tech Stack |
| quill-to-word | Export collaborative document to Word format. | In use | Tech Stack |

# **4\. Payments**

| Tool / Tech | Purpose | Status | Source |
| :---- | :---- | :---- | :---- |
| BTCPay Server | Per-Host payment infrastructure; owned and hosted by each Host. | Implemented (front-end under revamp) | Rev. 6 |
| Lightning Network | Fast payment rail for bookings; invoice generated via the Contact's BTCPay store. | In use | Rev. 6 |
| On-chain Bitcoin | Alternative payment rail to the Contact's on-chain address. | In use | Rev. 6 |
| LND (Lightning Network Daemon) | Lightning node the backend authenticates to via narrow-scope macaroon. | Baseline | Security |

# **5\. Calendar & Frontend Feature Libraries**

| Tool / Tech | Purpose | Status | Source |
| :---- | :---- | :---- | :---- |
| react-big-calendar | Chosen calendar UI library (MIT, already a dependency). Replaces the custom React grid for Version 0\. | Chosen; migration pending | Rev. 6 |
| FullCalendar | Evaluated as calendar UI alternative; NOT chosen (only needed for resource/multi-column views beyond Version 0 scope). | Evaluated, rejected | Rev. 6 |
| Nager.Date | Public-holiday API; to be geolocated to the user's locale, defaulting to the Philippines. | In use | Rev. 6 |
| face-api.js | ML-assisted liveliness check (face detection). | In use | Rev. 6 (ML) / Tech Stack |
| react-camera-pro | Camera capture for the liveliness check. | In use | Tech Stack |

# **6\. Frontend & Build**

*From the Rev. 4 Tech Stack block; same repository, not re-stated in the Rev. 6 body.*

| Tool / Tech | Purpose | Status | Source |
| :---- | :---- | :---- | :---- |
| React 18 | Frontend framework. | In use | Tech Stack |
| TypeScript | Frontend language. | In use | Tech Stack |
| Vite 6 | Build tool / dev server. | In use | Tech Stack |
| React Router DOM 7 | Client-side routing. | In use | Tech Stack |
| Zustand | State management. | In use | Tech Stack |
| Material UI | Component library (with Font Awesome and React Icons for icons). | In use | Tech Stack |
| SweetAlert2 | Alert / modal dialogs. | In use | Tech Stack |
| Axios | Frontend HTTP client. Note: see reconciliation flag below. | In use | Tech Stack |
| JWT | Auth token mechanism. Note: see reconciliation flag below. | In use | Tech Stack |
| ESLint / TypeScript ESLint | Linting. | In use | Tech Stack |

# **7\. Infrastructure & Operations**

*Primarily from the companion Security draft's baseline controls, referenced by Rev. 6's Security section.*

| Tool / Tech | Purpose | Status | Source |
| :---- | :---- | :---- | :---- |
| Tailscale (primary) / WireGuard (fallback) | Admin-plane VPN and onboarding remote access; SSH and DB admin port bound behind it. | Baseline | Rev. 6 / Security |
| Caddy | Reverse proxy; TLS 1.3 termination, Let's Encrypt, HSTS, rate limiting. | Baseline | Security |
| nftables | Host firewall (default-deny). | Baseline | Security |
| LUKS | Full-disk encryption at rest. | Baseline (opt-in at provisioning) | Security |
| Argon2id | Password-hashing / key-derivation for the encrypted nsec store. | Baseline | Rev. 6 / Security |
| fail2ban | Brute-force protection on SSH. | Baseline | Security |
| AppArmor | Mandatory access control profiles for the app and BTCPay containers. | Baseline | Security |
| pgBackRest | Encrypted PostgreSQL backups to an offsite target. | Baseline | Security |
| CrowdSec / Cloudflare | DDoS / bot mitigation (operator choice). | Baseline / operator choice | Security |
| Prometheus / Grafana / Alertmanager | Metrics, dashboards, alerting. | Baseline defaults | Security |
| Loki / Wazuh / vector | Log aggregation and SIEM (operator-run, optional). | Baseline / optional | Security |
| AIDE | File-integrity monitoring. | Baseline | Security |
| minisign | Signed release verification for the update channel. | Baseline | Security |
| CycloneDX (SBOM), cargo audit, cargo deny | Dependency scanning and Software Bill of Materials in CI. | Baseline | Security |

# **8\. Proposed / Under Open Decision (Not Adopted)**

| Tool / Tech | Purpose | Status | Source |
| :---- | :---- | :---- | :---- |
| IndexedDB | Client-side (browser) storage for a proposed client-controlled case-data model (end-user copy). | Open Decision | Rev. 6 |
| SQLite (client-side) | Local per-party case-data store in the same client-controlled proposal (no shared server-side case-file table). | Open Decision | Rev. 6 |
| Schedule-X / Toast UI Calendar / DayPilot | Other calendar UI libraries considered in the comparison; not chosen (react-big-calendar selected). | Evaluated, rejected | Rev. 6 |

# **9\. Known Reconciliation Flags**

Points where the documents disagree with each other or with themselves — worth resolving when the Tech Stack block is folded into Rev. 6\. Not errors in this inventory; they reflect real inconsistencies in the source documents.

* **Auth mechanism.** The Rev. 4 Tech Stack block lists Axios \+ JWT for HTTP/auth. The Security draft specifies NIP-98 signed requests plus short-lived session cookies, and calls the JWT/refresh\_tokens approach superseded. These need reconciling into a single stated auth model.

* **Web framework.** Earlier notes said Axum; corrected to Actix Web this session. Confirm no stray Axum references remain in the repository or other companion docs.

* **Calendar library.** The Rev. 4 Tech Stack block says “Calendar: Unclear as of now.” Rev. 6 resolves this to react-big-calendar — the Tech Stack block should be updated to match once merged.

* **Marmot repository.** Confirmed as marmot-protocol/marmot (an earlier draft cited parres-hq/marmot).

# **10\. Companion Documents Referenced**

* MIL - Online — Security (Rev. 4 Draft, v4) — threat model, baseline controls, operator responsibilities.

* MIL - Online — Payment Architecture — Lightning/BTCPay flows and custody considerations.

* MIL - Online — Backend Stack (Rust with Actix Web, tokio, sqlx, reqwest on Debian 12).

* MIL - Online — Calendar Library Comparison (react-big-calendar, FullCalendar, Schedule-X, Toast UI, DayPilot vs. NIP-52 as store).

* Figma design — figma.com/design/NKle8Z7McLJ9foNJGPIzyo/MIL-Online

