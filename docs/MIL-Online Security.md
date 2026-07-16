**MIL - Online — Security**

*Rev. 4 Draft, v4*

This section is written in three parts: the threat model, the controls the maintainer team ships in every Server image, and the controls each Server operator owns after they take delivery. Together they draw the line between what MIL - Online warrants as a software vendor and what the operator is on the hook for.

The security baseline follows the **Open Worldwide Application Security Project (OWASP)** first, because OWASP gives concrete, testable requirements at the application and operations layers. The International Organization for Standardization / International Electrotechnical Commission (ISO/IEC) 27000-series references already adopted elsewhere in this document sit on top as the governance framing. Where a control below has a natural OWASP anchor, it is named inline; the mapping in §5 gives the full picture.

# **1\. Threat Model**

**What we are protecting.** Client and lawyer identity documents, affidavits, and liveliness-check artifacts; case descriptions and files; login keys and sessions; invoices and referral records; Lightning node keys and channel state; the Server's own credentials and audit logs.

**Where the trust lines are.**

* The browser holds the user's session token. The Nostr secret key (nsec) is either held encrypted in browser storage or unlocked on the Server with the user's password — never sent in the clear.

* Each Server is its own trust boundary. Servers do not read each other's data.

* Nostr relays are treated as untrusted transport. Sensitive messages (Marmot, running on Messaging Layer Security — MLS) are end-to-end encrypted before they touch a relay.

* The maintainer team controls only the software release channel and the Global Directory. It does not hold operator data and does not push updates without operator approval.

**Who we are defending against.**

| Who | What they can do | How we stop them |
| :---- | :---- | :---- |
| External attacker on the internet | Scans the public Internet Protocol (IP) address, tries known exploits, credential stuffing, Distributed Denial-of-Service (DDoS). | Firewall default-deny, Transport Layer Security (TLS) 1.3 at the reverse proxy, rate limiting, CrowdSec or Cloudflare in front, dependency scanning in Continuous Integration (CI). |
| Malicious Contact Lawyer | Uses their real login to poke at other Contacts' data or tamper with invoices. | Authorization check on every query (never trust the request), per-account rate limits, audit log of privileged reads. |
| Malicious client | Reads other clients' cases, spams bookings, uploads malicious files. | Session scoped to the owner npub, file type and size validation, virus scan on uploads, Completely Automated Public Turing test to tell Computers and Humans Apart (CAPTCHA) at signup. |
| Compromised Server host | Root access. Reads the database, drains the hot Lightning wallet, forges referrals. | Full-disk encryption, column encryption on the key store and Personally Identifiable Information (PII), hot-wallet cap with cold-storage sweep, tamper-evident logs shipped off-box. |
| Rogue Server Lawyer | The legitimate operator abuses their own instance: harasses Contacts, fakes reviews, withholds referrals. | Contact data portability, disclosure of conflicts to clients, directory-level reputation, National Privacy Commission (NPC) registration puts accountability on the operator. |
| Supply-chain compromise | A poisoned update reaches every Server through the release channel. | Signed releases, operator-approved updates, published Software Bill of Materials (SBOM) and changelog, security advisory feed. |
| Network-adjacent attacker | Sits on the Local Area Network (LAN) or Internet Service Provider (ISP) path, intercepts traffic, spoofs Domain Name System (DNS). | TLS everywhere, HTTP Strict Transport Security (HSTS) with preload, Domain Name System Security Extensions (DNSSEC) where available. |
| Physical or insider | Walks off with the disk, uses an unlocked terminal. | Full-disk encryption, screen-lock policy, controlled physical access, encrypted offsite backups. |

**Out of scope here.** Lightning-payment custody questions are handled in the payment-architecture document. Compliance with the Philippine Data Privacy Act sits with each Server operator, not with the maintainer team.

# **2\. Baseline Controls (Shipped by the Maintainer)**

These controls arrive with the Server image or are applied by the provisioning script during onboarding. Operators inherit them by default.

## **2.1 Network Perimeter**

* Host firewall (nftables) defaults to deny. Only Hypertext Transfer Protocol (HTTP, port 80\) and HTTP Secure (HTTPS, port 443\) are public; the Lightning peer-to-peer (P2P) port is opened only if the operator chooses to run a public Lightning Network (LN) node.

* Secure Shell (SSH) and the database admin port are not on the public internet. They are reachable only over Tailscale (or WireGuard as a fallback), which the provisioning script installs.

* Caddy is the reverse proxy. It terminates TLS 1.3, handles automatic Let's Encrypt certificates, and sets HSTS.

* Rate limiting is enforced at Caddy, with tighter limits on login and registration endpoints.

## **2.2 Host Hardening (Debian 12\)**

* Automatic security updates are on by default, with a nightly reboot window the operator can change.

* SSH is key-only. Root login is disabled. fail2ban is enabled.

* Standard kernel hardening applied: Transmission Control Protocol (TCP) SYN cookies, reverse-path filtering, ptrace scope restricted, IP forwarding off.

* AppArmor profiles cover the Actix Web binary and the Bitcoin Payment (BTCPay) Server containers.

* The baseline is aligned to the Center for Internet Security (CIS) Debian 12 Benchmark, Level 1\. Any deviation is recorded in the provisioning changelog.

## **2.3 Application Layer (Actix Web) — OWASP-aligned**

The application follows the OWASP Application Security Verification Standard (ASVS) 4.0 as a checklist and the OWASP Top 10 as the hazard list. The baseline target is ASVS Level 2\.

* **Authentication (ASVS V2).** Login uses the user's password to unlock the nsec (either browser-stored encrypted, or decrypted server-side and returned as a session token). The session cookie is HttpOnly, Secure, SameSite=Strict, and short-lived. The nsec is never pasted into a form field on routine logins.

* **Session management (ASVS V3).** Sessions expire on inactivity — 30 minutes for privileged roles, 24 hours for clients. Session identifiers are rotated on privilege change.

* **Access control (ASVS V4, Top 10 A01 Broken Access Control).** Every query includes the requester's identity, and the query builder refuses to run without it. There is no "admin only checks in the frontend" surface.

* **Injection (ASVS V5, Top 10 A03 Injection).** All Structured Query Language (SQL) is parameterized through sqlx. String interpolation into SQL is blocked by a clippy lint in CI.

* **Cryptographic storage (ASVS V6, Top 10 A02 Cryptographic Failures).** See §2.4 and §2.5 for at-rest encryption and key management.

* **Input validation (ASVS V5).** Requests are validated against a schema before touching the database. Anything not matching is rejected up front.

* **Logging and monitoring (ASVS V7, Top 10 A09 Security Logging and Monitoring Failures).** Structured JavaScript Object Notation (JSON) logs via tracing. The nsec, session tokens, invoice preimages, and full document bodies are redacted before logging.

* **Configuration (ASVS V14, Top 10 A05 Security Misconfiguration).** Strict Content Security Policy (CSP): no inline scripts, connect-src limited to the configured relay set and the local BTCPay origin.

* **Dependencies (Top 10 A06 Vulnerable and Outdated Components).** cargo audit and cargo deny run on every release. Advisories block the release. A CycloneDX SBOM ships with each build.

## **2.4 Data at Rest**

* PostgreSQL binds to localhost. The Actix Web app connects as a least-privilege role — Data Manipulation Language (DML: SELECT/INSERT/UPDATE/DELETE) on its own tables, no Data Definition Language (DDL). Migrations run under a separate role.

* The provisioning script offers Linux Unified Key Setup (LUKS) full-disk encryption. The operator holds the passphrase.

* Column-level encryption via pgcrypto covers the highest-sensitivity fields: the encrypted nsec store, affidavit content, liveliness-check artifacts, and free-text case descriptions. The column key lives in systemd credentials, not on disk in cleartext.

* Backups (pgBackRest) are encrypted at the tool level and streamed to an operator-configured offsite target. Quarterly restore drills are recorded in the runbook.

## **2.5 Key Management**

Because MIL - Online generates the Nostr public key (npub) / Nostr secret key (nsec) pair on the Server at account creation, this subsection defines how those keys are handled from birth to retirement. This is a deliberate design choice: legal clients and many lawyers will not reliably use a browser signer extension or safely store a self-generated key. Server-side generation trades some self-sovereignty for a workable onboarding flow appropriate to the audience.

* **Generation.** The nsec is generated inside an ephemeral in-memory context on the Server, immediately encrypted with a key derived from the user's password (Argon2 — memory-hard password hashing function, id variant), and only then written to storage.

* **Delivery.** The nsec is shown to the user exactly once at registration, with copy-to-clipboard and a strong nudge to store it in a password manager. It is never sent by email or any other channel.

* **Storage.** At rest, the nsec exists only in encrypted form. The Server cannot read it without the user's password. Reads of the key store are audit-logged.

* **Login.** The password unlocks the nsec so the Server can sign on the user's behalf for that session, or (preferred where feasible) the browser decrypts a locally-stored copy and signs challenges itself. Either way, the nsec is not pasted into a form on every login.

* **Recovery.** Password reset with identity re-verification is the standard path. For Super Lawyer accounts, a break-glass procedure requires a second operator or maintainer to co-sign.

* **Rotation and upgrade.** Users may later rotate to a self-managed key generated in a Nostr Implementation Possibility 07 (NIP-07) browser extension. The old npub is retired and the new npub inherits the account's standing.

* **Retirement.** On account deletion, the encrypted nsec and the user's password hash are destroyed. The npub itself may be retained in denial or audit logs, but without the private key it is only an identifier.

## **2.6 Lightning / BTCPay**

* The Actix Web backend authenticates to the Lightning Network Daemon (LND) with a narrow-scope macaroon (invoice \+ readonly). The admin macaroon is not exposed to the application.

* Static Channel Backups (SCB) are written to the encrypted backup target on every channel event.

* A hot-wallet cap is enforced. Balances above the cap trigger an operator notification to sweep to cold storage.

* Watchtowers are enabled by default for LN nodes that may go offline.

## **2.7 Update Channel**

* Releases are signed (minisign). The Server verifies the signature before applying.

* Updates are operator-approved. The maintainer team does not push updates directly to operator hosts.

* Critical Common Vulnerabilities and Exposures (CVE) patches ship within 7 days of disclosure. Non-critical patches ship within 30\. A public changelog and advisory feed are maintained.

## **2.8 Logging and Monitoring (Defaults)**

* Application logs (JSON) plus auditd on the host. Logs aggregate locally by default and can be shipped to operator-run Loki or Wazuh (open-source Security Information and Event Management — SIEM) via a provided vector config.

* Prometheus metrics on the loopback interface, plus a starter Grafana dashboard and Alertmanager ruleset.

* File-integrity monitoring via the Advanced Intrusion Detection Environment (AIDE) on /etc, /usr/bin, and the Actix Web binary path.

# **3\. Operator Responsibilities**

These items sit outside the vendor's control. Each Server operator configures and maintains them. The onboarding conference call walks through each, and the operator signs an acknowledgment before the Server appears in the Global Directory.

## **3.1 Legal and Regulatory**

* Register as Personal Information Controller (PIC) with the National Privacy Commission (NPC) under Republic Act 10173 (RA 10173, the Data Privacy Act of 2012). Under the federation model, the operator is the PIC — the maintainer team is not.

* Publish a privacy notice and appoint a Data Protection Officer (DPO) as required by NPC circulars.

* Notify the NPC and affected data subjects within 72 hours of a confirmed personal data breach.

* Meet local record-keeping obligations for legal-services providers.

## **3.2 Key and Secret Custody**

* Custody of the LUKS passphrase. The maintainer team does not hold a copy.

* Custody of the LN wallet seed and Static Channel Backup, stored offline and geographically separated from the host.

* Custody of the operator's own nsec, used to sign the Server's directory announcements.

* Rotation procedures for BTCPay Application Programming Interface (API) keys and the pgcrypto column key when staff change.

## **3.3 Backups and Recovery**

* Backup target that satisfies 3-2-1: three copies, two media, one offsite. Offsite is encrypted.

* Quarterly restore drill, recorded in the runbook.

* Recovery Point Objective (RPO — how much data loss is tolerable) and Recovery Time Objective (RTO — how fast service must return) agreed with firm leadership, per data class.

## **3.4 Monitoring and Incident Response**

* Alertmanager routes to a channel monitored in real time (Signal group, phone tree, or paging service).

* Incident Response (IR) plan naming the on-call, secondary, and the escalation path to the maintainer team.

* Vulnerability disclosure address published at /.well-known/security.txt per Request for Comments (RFC) 9116\.

* Post-incident review after every Severity-1 (Sev-1) or Severity-2 (Sev-2) incident, filed in the runbook.

## **3.5 Physical and Personnel**

* Physical access controls at the hosting site (locked cabinet or reputable colocation).

* Named list of staff with root or database-admin access, reviewed at least annually.

* Onboarding and offboarding checklist for any privileged access.

## **3.6 Operator Configuration Choices**

* The Nostr relay set for announcements and Marmot messaging. A default set is suggested but not required.

* Whether to sit behind a third-party Content Delivery Network (CDN) or Web Application Firewall (WAF), such as Cloudflare. This is a trust decision: TLS termination at the CDN means the CDN operator sees plaintext traffic.

* Retention windows beyond the six-month minimum for removed-Contact records.

* DNS domain, TLS certificate authority, and any hardening beyond CIS Level 1\.

# **4\. Governance Framing (ISO/IEC 27000 Series)**

The OWASP-aligned controls above are the concrete practice layer. The ISO/IEC 27000 series is the management layer that sits on top of them.

* **ISO/IEC 27001** — the Information Security Management System (ISMS) framework each Server operator maintains for their own tenant. Risk assessment, control selection, continual improvement.

* **ISO/IEC 27002:2022** — the control catalog. The baseline in §2 and the operator items in §3 map primarily to Annex A.5 (organizational), A.6 (people), A.7 (physical), and A.8 (technological).

* **ISO/IEC 27017** — cloud-services controls. Applies to each operator in their role providing a service to their Contacts and Clients.

* **ISO/IEC 27018** — PII in public clouds. Applies to each operator using third-party hosting.

* **ISO/IEC 27701** — the Privacy Information Management System (PIMS) extension. Registration as PIC with the NPC (§3.1) is the Philippine implementation.

# **5\. Mapping: OWASP → ISO/IEC 27002:2022**

Quick reference for auditors and reviewers. This is indicative, not an audit.

* OWASP ASVS V2 (Authentication) → ISO/IEC 27002 A.8.5 Secure authentication.

* OWASP ASVS V3 (Session management) → ISO/IEC 27002 A.8.5, A.8.15 Logging.

* OWASP ASVS V4 (Access control) → ISO/IEC 27002 A.5.15–A.5.18, A.8.3 Information access restriction.

* OWASP ASVS V5 (Validation, sanitization, encoding) → ISO/IEC 27002 A.8.28 Secure coding.

* OWASP ASVS V6 (Cryptographic storage) → ISO/IEC 27002 A.8.24 Use of cryptography.

* OWASP ASVS V7 (Errors and logging) → ISO/IEC 27002 A.8.15 Logging, A.8.16 Monitoring activities.

* OWASP ASVS V14 (Configuration) → ISO/IEC 27002 A.8.9 Configuration management, A.8.32 Change management.

* OWASP Top 10 A02 (Cryptographic Failures) → ISO/IEC 27002 A.8.24.

* OWASP Top 10 A05 (Security Misconfiguration) → ISO/IEC 27002 A.8.9.

* OWASP Top 10 A06 (Vulnerable and Outdated Components) → ISO/IEC 27002 A.8.8 Management of technical vulnerabilities.

* OWASP Top 10 A09 (Security Logging and Monitoring Failures) → ISO/IEC 27002 A.8.15, A.8.16.

# **6\. Open Items for Rev. 4 Review**

* Confirm the session model: server-side nsec unlock on password, or browser-side encrypted-nsec unlock. Update the schema (drop refresh\_tokens if not used).

* Decide the default Nostr relay set for announcements and Marmot messaging.

* Decide the URL and format of the public CVE / advisory feed.

* Confirm the minimum-supported-version window for Global Directory listing (proposal: current release minus one minor version).

* Confirm the pgcrypto column-encryption scope, since it affects search and reporting behavior.

* Confirm the break-glass procedure for Super Lawyer account recovery — who co-signs, and how the identity re-verification works.

# **Appendix A. Acronym Glossary**

For quick reference. Acronyms are expanded on first use in the text; this glossary consolidates them.

* AIDE — Advanced Intrusion Detection Environment

* API — Application Programming Interface

* ASVS — Application Security Verification Standard (OWASP)

* BTCPay — Bitcoin Payment (Server)

* CAPTCHA — Completely Automated Public Turing test to tell Computers and Humans Apart

* CDN — Content Delivery Network

* CI — Continuous Integration

* CIS — Center for Internet Security

* CSP — Content Security Policy

* CVE — Common Vulnerabilities and Exposures

* DDL — Data Definition Language

* DDoS — Distributed Denial-of-Service

* DML — Data Manipulation Language

* DNS — Domain Name System

* DNSSEC — Domain Name System Security Extensions

* DPO — Data Protection Officer

* HSTS — HTTP Strict Transport Security

* HTTP — Hypertext Transfer Protocol

* HTTPS — HTTP Secure

* IP — Internet Protocol

* IR — Incident Response

* ISMS — Information Security Management System

* ISO/IEC — International Organization for Standardization / International Electrotechnical Commission

* ISP — Internet Service Provider

* JSON — JavaScript Object Notation

* LAN — Local Area Network

* LN — Lightning Network

* LND — Lightning Network Daemon

* LUKS — Linux Unified Key Setup

* MLS — Messaging Layer Security

* NIP — Nostr Implementation Possibility

* NPC — National Privacy Commission (Philippines)

* npub — Nostr public key

* nsec — Nostr secret key

* OWASP — Open Worldwide Application Security Project

* P2P — Peer-to-Peer

* PIC — Personal Information Controller

* PII — Personally Identifiable Information

* PIMS — Privacy Information Management System

* RA — Republic Act

* RFC — Request for Comments

* RPO — Recovery Point Objective

* RTO — Recovery Time Objective

* SBOM — Software Bill of Materials

* SCB — Static Channel Backup

* Sev-1 / Sev-2 — Severity 1 / Severity 2 (incident classification)

* SIEM — Security Information and Event Management

* SQL — Structured Query Language

* SSH — Secure Shell

* TCP — Transmission Control Protocol

* TLS — Transport Layer Security

* WAF — Web Application Firewall

# **Sources**

* OWASP Application Security Verification Standard 4.0 — https://owasp.org/www-project-application-security-verification-standard/

* OWASP Top 10 (2021) — https://owasp.org/www-project-top-ten/

* OWASP Cheat Sheet Series — https://cheatsheetseries.owasp.org/

* CIS Debian Linux 12 Benchmark — https://www.cisecurity.org/benchmark/debian\_linux

* ISO/IEC 27002:2022 — https://www.iso.org/standard/75652.html

* ISO/IEC 27017 — https://www.iso.org/standard/43757.html

* ISO/IEC 27018 — https://www.iso.org/standard/76559.html

* ISO/IEC 27701 — https://www.iso.org/standard/71670.html

* Philippine Data Privacy Act (RA 10173\) — https://www.privacy.gov.ph/data-privacy-act/

* RFC 9116 (security.txt) — https://datatracker.ietf.org/doc/rfc9116/

* Nostr NIP-07 (browser signer) — https://github.com/nostr-protocol/nips/blob/master/07.md

* Marmot protocol — https://github.com/parres-hq/marmot

* Caddy — https://caddyserver.com/docs/

* BTCPay Server deployment — https://docs.btcpayserver.org/Deployment/

* 

