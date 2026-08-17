# MIL - Online Storage Architecture

![MIL - Online Storage destinations](./mil-online-storage-map.png)

## Overview

MIL - Online routes uploaded content to different storage destinations depending on **who uploaded it**, **what type of content it is**, and **who is allowed to see it**. This document walks through each storage path, explains the reasoning behind the split, and then addresses the two problem areas flagged in red on the map: the **Nostr relay broadcast path** (NIP-57 zap receipts) and the **S3 bucket path** for private uploads.

---

## 1. Storage Destinations and Why They're Separated

### Blossom Server — Private, non-financial user uploads
**Path:** All users → Profile and banner → Private? (No) → Nostr → Blossom Server

Profile pictures and banners marked non-private are content-addressed blobs with no legal sensitivity. Blossom (a Nostr-native blob storage protocol) is a natural fit here because this content is already tied to a user's Nostr identity and doesn't need relational database structure — it's fetched by hash, cached, and served like any CDN asset. There's no confidentiality requirement, so a simpler, decentralized-friendly store makes sense instead of provisioning it in the main application database.

### S3 services of MIL - Online instance (GCP, AWS, etc.) — Private uploads
**Path:** All users → Profile and banner → Private? (Yes) → S3 services

When a user marks an upload private, it's redirected to the instance's own object storage (GCS/S3-compatible) rather than a shared Nostr blob store. This keeps private content inside the federated instance's own security boundary instead of publishing it to Blossom infrastructure that other relays/clients might cache or mirror. This is the correct instinct — object storage under your own IAM control is the right place for anything private.

### Gemma → Lawyer and paralegal w/ manual verification — Pro bono / Indigency documents
**Path:** Clients → Probono and Indigency → Gemma → Lawyer and paralegal w/ manual verification → database

Indigency proof and pro bono intake documents go through a dedicated verification queue (Gemma) before landing in the shared database record. These documents are inherently linked to a **client's eligibility status**, not to a specific lawyer-client engagement, which is why a single shared record makes sense architecturally (see Section 3 for the confidentiality caveat).

### Lawyer, Client, and MIL - Online (the app) → Invoices
**Path:** Clients → Invoice → Lawyer, Client, and MIL - Online (the app) → LUD-21 → NIP-57 kind 9735 → BTCPay → database (invoice string and receipt status only)

Invoices are visible to three parties by design: the client (who's paying), the lawyer (who's owed), and the app itself (which needs to confirm settlement to unlock the next workflow step). The **verification tier cascade** — LUD-21 first, falling back to NIP-57 zap receipts, falling back to BTCPay — reflects the tiered Lightning verification framework: not every lawyer's wallet supports the same proof-of-payment method, so the system tries the most private/direct method first and degrades gracefully. Critically, only the **invoice string and receipt status** are persisted to the database — not full payment metadata — minimizing what's stored long-term.

### Lawyer, Client → Manual proof verification
**Path:** Clients → Manual proof verification → Lawyer, Client → Lawyer manual verification → local (SQLite) → database

When automated verification isn't available, proof of payment or proof of service is manually confirmed between lawyer and client directly, and logged locally before being reconciled into the central database. Keeping this local-first (SQLite) rather than writing straight to the shared database gives a lawyer's instance a durable record even if central sync is briefly unavailable — useful for offline-tolerant, federated deployments.

### Superadmin → Lawyer identity/verification documents
**Path:** Lawyers → Lawyer ID Card / Face Verification / Affidavit / IBP → Superadmin → Superadmin manual verification → database

Lawyer onboarding documents (bar ID, face verification, affidavits, IBP membership) are the most sensitive category on the map — they're identity documents, not case documents — so they're routed to a distinct manual verification stage run by the platform's superadmin rather than by any individual lawyer's client-facing flow. This is appropriately separated from client/case data, but as discussed in Section 3, "routed to superadmin" and "readable by superadmin" need to be two different things.

---

## 2. Problems with the Red-Marked Paths

### Problem A — NIP-57 kind 9735 relay broadcast (Lightning verification fallback)

When LUD-21 verification isn't available, the system falls back to a Nostr **zap receipt (kind 9735)**. The issue: zap requests and receipts are **ordinary public Nostr events**, broadcast to whatever relays are listed in the zap request. Unlike LUD-21 (a private, point-to-point HTTPS call between MIL - Online and the lawyer's wallet server), a zap receipt is:

- Unencrypted by default.
- Published to public relay infrastructure that anyone can read.
- Contains sender pubkey, recipient pubkey, the full BOLT11 invoice string, amount (derivable from the invoice), and any comment text attached to the zap.

For a legal-services platform, this means a payment relationship between a specific client and lawyer — and potentially case-adjacent comment text — can end up sitting on public, third-party-operated relay infrastructure indefinitely. This is a genuine confidentiality leak vector, not just a technical inconvenience.

### Problem B — S3 bucket for private uploads (Superadmin visibility)

The "Private" branch correctly routes sensitive uploads to the instance's own S3-compatible storage instead of the shared Blossom path. However, the diagram doesn't distinguish **where content lands** from **who can read it**. If superadmin's IAM role has broad `storage.objects.get` access across the bucket (or project), then:

- Documents that should only be visible to a client and their specific lawyer (e.g., indigency proof, case-related private uploads) become readable by the platform superadmin by default.
- This applies even though GCS/S3 itself is secure at the infrastructure level (encryption at rest and in transit, IAM, audit logging) — the leak isn't a storage-provider vulnerability, it's an **authorization scoping problem** in how MIL - Online's own roles are configured.

In short: storage location and storage isolation are not the same thing. A shared bucket is only as private as the access policy layered on top of it.

---

## 3. How We Resolve Them

### Resolving Problem A — Private relay for zap receipts

- MIL - Online constructs the zap request itself (rather than relying on a generic Nostr client), so it can **hardcode the `relays` tag** to point only at relay(s) it controls.
- That relay must enforce **NIP-42 authentication** on both:
  - **Write access** — only MIL - Online's backend (and the lawyer's LNURL server, when publishing the receipt) can publish events, preventing spam or forged receipts.
  - **Read access** — only authorized parties (MIL - Online's backend, the specific lawyer/client pair involved) can subscribe and read events back, preventing public disclosure.
- Strip or never populate the zap comment/content field with case-related text — this is fully within MIL - Online's control regardless of relay trust.
- **Known limitation to document:** not every lawyer's wallet/LNURL backend will honor the `relays` tag in the zap request — some implementations hardcode their own default relay set. This means a private relay reduces but does not eliminate the exposure risk. For this reason, LUD-21 (Tier 1) should always be preferred when a lawyer's wallet supports it; the private relay is a defense-in-depth measure for Tier 2, not a full substitute for LUD-21's point-to-point privacy.

### Resolving Problem B — Access-scoped storage instead of bucket-level trust

- Keep **pro bono documents in a shared bucket** (your instinct here is reasonable) but bind access via **per-object ownership metadata tied to the client's account**, not the accepting lawyer's. This means a case transferred to a different lawyer is a re-grant of access to the same object — no duplication, no reupload — while access is still checked per-object rather than per-bucket.
- Scope the **superadmin IAM role narrowly**: superadmin should retain permissions for bucket configuration, storage lifecycle management, and moderation metadata, but **not** standing `storage.objects.get` rights on buckets holding privileged client/lawyer documents.
- For legitimate emergency cases (abuse reports, legal holds), implement a **break-glass access path** — a separate, explicitly logged, time-boxed role grant — rather than always-on read access.
- Layer **CMEK (Customer-Managed Encryption Keys)** on sensitive buckets, with the KMS key scoped away from the superadmin's service account, so that even a future IAM misconfiguration doesn't automatically translate into readable plaintext.
- Enable **uniform bucket-level access** to eliminate legacy per-object ACLs that are easy to misconfigure into accidental public exposure, and turn on **Cloud Audit Logs** so every read of a privileged document is attributable to a specific identity and timestamp.

Together, these changes mean the storage *location* on the map stays the same, but the *access boundary* actually matches what the diagram implies — "who should see" a document is enforced by policy, not just by which arrow it followed on the way in.
