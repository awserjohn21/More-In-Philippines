> **Historical.** The on-device AI screening subsystem this describes (Gemma/ONNX workers for certificates of indigency and lawyer affidavits) was removed. Lawyer identity and affidavit checks are now submitted through MIL - Offline and reviewed by people; see the repo-root `README.md` (Legal-aid screening and Roles sections). Kept only as a record of the old design.

<a id="readme-top"></a>

# MIL - Online — Affidavit of Lawyer Screening (Onboarding Guide for Bayani)

Welcome, Bayani. 👋 This document explains the **Affidavit of Lawyer screening process end-to-end**, why it exists, how a lawyer goes through it, what the code does at each step, and **what is still unfinished** (your upcoming task: international / global lawyer verification).

Read this top to bottom once. It is written so you can be productive fast and **make zero wrong assumptions**. When in doubt, trust the code at the file:line references over any prose, including this doc.

> 📌 **Branch & context:** All code described here lives on the `ralph-dev` branch of MIL - Online (the `webrtc/` app — the only actively developed app in this monorepo). Doc written 2026-06-24.

> 🧭 **One-line summary:** A lawyer cannot be auto-verified against a global bar registry (no such API exists), so instead they submit a **notarized + apostilled Affidavit of Lawyer**, an on-device AI model (**Gemma-4-E2B-IT**) pre-screens the scanned affidavit for format compliance, and a **Super Admin or Paralegal human reviewer** makes the final approve/reject decision.

> ⚠️ **Scope note:** This feature was completed in **MIL - Online (AD) web app** and, like the Certificate of Indigency screening, was **ported to the MIL - Offline (VD) mobile app**. This guide documents the AD web implementation, which is the source of truth.

## 📑 Table of Contents

<ol>
  <li><a href="#why">📘 Why This Exists (The Problem)</a></li>
  <li><a href="#glossary">📖 Glossary (read this if any term is new)</a></li>
  <li><a href="#flow">🔄 End-to-End Process Flow</a></li>
  <li><a href="#lawyer-side">📝 Step-by-Step: The Lawyer's Journey</a></li>
  <li><a href="#ai-screening">🤖 The AI Screening Layer (Gemma)</a></li>
  <li><a href="#superadmin">🧑‍⚖️ The Human-in-the-Loop (Super Admin / Paralegal Review)</a></li>
  <li><a href="#architecture">🏗️ Key Files & Architecture</a></li>
  <li><a href="#data">🗄️ Database & API Reference</a></li>
  <li><a href="#your-task">🚧 YOUR TASK: Global / International Verification</a></li>
  <li><a href="#checklist">✅ Quick-Start Checklist</a></li>
</ol>



<a id="why"></a>
## 📘 Why This Exists (The Problem)

A core trust question on the platform is: **"Is this person actually a licensed lawyer?"**

There are two ways to answer it:

| Approach | Status | Why |
|---|---|---|
| **API call to a lawyer registry** (auto verification) | ❌ Not available globally | There is **no single public "lawyer list" API** that works across countries. For the **Philippines** we *do* have the **Integrated Bar of the Philippines (IBP)** as a reference registry, but there is still **no programmatic lawyer-list API** wired into MIL - Online today. |
| **Affidavit of Lawyer + human review** (this feature) | ✅ Complete for the Philippine path | Instead of trusting an API, we make the lawyer swear a legally binding, **notarized and apostilled** affidavit. AI pre-screens it for format; a **Super Admin or Paralegal** reviewer makes the final call. |

So the **Affidavit of Lawyer screening is the alternative to API-based lawyer verification.** It deliberately keeps a **human in the loop** because we are accepting legal liability for who we vouch for — we cannot fully automate that decision.

> 💡 **Mental model:** This feature is the **twin of the Certificate of Indigency screening** ([`docs/INDIGENCY_SCREENING.md`](./INDIGENCY_SCREENING.md)). Same AI engine, same background-worker architecture, same "AI pre-screens → human decides" pattern. If you understand one, you understand both. The differences are: a different document type, **9 compliance fields instead of a single title check**, and an extra **embossed notary-seal detector**.

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<a id="glossary"></a>
## 📖 Glossary

Don't skip this — the process is full of legal terms that the code references directly.

| Term | What it means here |
|---|---|
| **Affidavit of Lawyer** | A sworn written statement where the lawyer declares, under oath, that they are a duly admitted, active, in-good-standing licensed lawyer. MIL - Online **generates this document** as a PDF for the lawyer to print. |
| **IBP** | **Integrated Bar of the Philippines** — the official national organization of Philippine lawyers. The affidavit embeds the lawyer's IBP ID card image as proof of identity (Philippine path). |
| **Notarization** | A notary public witnesses the lawyer signing the affidavit and stamps/seals it. This produces the **jurat** ("SUBSCRIBED AND SWORN to before me...") and the **notarial registry** (Doc. No. / Page No. / Book No. / Series of). |
| **Jurat** | The notary's certification block at the bottom of the affidavit confirming the affiant swore to it. |
| **Apostille** | An international authentication certificate (under the **Hague Apostille Convention**) that makes a notarized document legally recognized in other member countries. The lawyer obtains this **after** notarization. |
| **Dry seal / embossed seal** | A raised (not inked) impression pressed into the paper by the notary. The backend has a dedicated detector for this because it's hard for the AI model to "see" — see [AI screening](#ai-screening). |
| **Super Admin** | A distinct staff role (DB-seeded only, not self-registered) with full Host Dashboard access. Approves or rejects lawyers, among other privileges. **This is one half of the "human in the loop."** |
| **Paralegal** | A distinct staff role, account-created via Super Admin invite only. Granted independent reviewer access to the same lawyer-approval queue as Super Admin (via the tab-authorization matrix, see below) — **not** a stand-in label for Super Admin, and not the same account. **This is the other half of the "human in the loop."** |
| **Affiant** | The person making the affidavit (here, the lawyer). |
| **`npub`** | The lawyer's Nostr public key — their identity on the platform. (Auth is passwordless via Nostr; see root `CLAUDE.md`.) |

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<a id="flow"></a>
## 🔄 End-to-End Process Flow

```text
                          ┌─────────────────────────────────────────────┐
   LAWYER (browser)       │  1. Fills signup form: name, country,        │
                          │     address, IBP/ID card photo, registry URL │
                          │  2. MIL - Online GENERATES the Affidavit PDF   │
                          │     (jsPDF, client-side)                      │
                          └───────────────────┬─────────────────────────┘
                                              │  prints the PDF
                                              ▼
                          ┌─────────────────────────────────────────────┐
   OFFLINE (real world)   │  3. Lawyer SIGNS it                          │
                          │  4. Lawyer has it NOTARIZED (jurat + seal)    │
                          │  5. Lawyer has it APOSTILLED                  │
                          │  6. Lawyer SCANS the finished affidavit       │
                          └───────────────────┬─────────────────────────┘
                                              │  uploads scan + ID card
                                              ▼
   LAWYER (browser /      POST /affidavit_screening/submissions
   VD mobile app)         (row inserted: status='pending',
                                          processing_state='queued')
                                              │
                                              ▼
   BACKEND WORKER         Background worker polls DB every 2s
   (Rust, on-device AI)   (FOR UPDATE SKIP LOCKED, concurrency = 1)
                          ├── embossed dry-seal detector (lower-left ROI)
                          ├── Gemma vision model reads the affidavit
                          ├── extracts 9 boolean compliance fields
                          └── label = compliant / non_compliant / unreadable
                                              │
                                              ▼
   LAWYER sees result     Frontend polls submission, shows live checklist
                          (9 items: green ✓ / red ✗ / amber "checking…")
                          + seal-detection panel
                                              │
                                              ▼  (if compliant → face verification step)
                          ┌─────────────────────────────────────────────┐
   SUPER ADMIN (human)    │  GET /api/superadmin/lawyers                  │
                          │  Reviews affidavit scan, ID, AI checklist,    │
                          │  seal result, selfie.                         │
                          │  POST .../{npub}/approve  OR  .../{npub}/reject│
                          └───────────────────┬─────────────────────────┘
                                              │ on approve
                                              ▼
                          users.approval_status = 'approved'
                          + a lawyer badge is generated (best-effort)
```

> ⚠️ **Critical point to internalize:** The AI **never approves anyone.** It only produces a pre-screening signal (a colored checklist) to make the human reviewer's job faster and more reliable. The final authority is always a human — Super Admin or Paralegal, both acting through the same reviewer queue. This is by design — it is the whole reason the feature exists.

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<a id="lawyer-side"></a>
## 📝 Step-by-Step: The Lawyer's Journey

### 1–2. Form + Affidavit generation (client-side PDF)

**File:** `src/components/Admin/Auth/signup/affidavitGeneration.tsx`

The lawyer fills a form (first/last name, middle initial, **country** — a 195-country dropdown with Philippines pinned first — address, **lawyer ID card photo**, and **lawyer registry website**). The component then builds the **"AFFIDAVIT OF LAWYER"** PDF entirely in the browser with `jsPDF`. The generated affidavit contains these exact sections (this is what the AI later checks for):

| Section | Generated text (abridged) | File:line |
|---|---|---|
| Opening declaration | "...of legal age, a citizen of `{country}`, with address at `{address}`, after having been duly sworn in accordance with law, hereby depose and state:" | `affidavitGeneration.tsx:332` |
| Clause 1 — Identity | "I am the person identified above as evidenced by my **Integrated Bar of the Philippines ID**:" (+ embedded ID card image) | `:368` |
| Clause 2 — Standing | "I am a **duly and currently admitted, active, in-good-standing, and licensed** lawyer/attorney-at-law, authorized to practice law in my country. This can be publicly verified through the registry in IBP." | `:386` |
| Clause 3 — Purpose | purpose statement (for verification by concerned person/entity) | `:~387` |
| Clause 4 — Oath | "I **declare under oath** (or affirmation) that the statements/attachments in this Affidavit are true and correct..." | `:388` |
| Closing | "**IN WITNESS WHEREOF**, I signed this Affidavit on `{today}` at `{address}`, Philippines." | `:399` |
| Notary jurat | "**SUBSCRIBED AND SWORN** to before me on `{today}` in the Philippines..." | `:413` |
| Notarial registry | "Doc. No. ___. / Page No. ___. / Book No. ___. / Series of `{year}`." | `:421` |

> 📌 Notice the affidavit is currently **Philippine-flavored** ("Integrated Bar of the Philippines", "...in the Philippines"). This hardcoding is exactly what makes the **international path unfinished** — see [Your Task](#your-task).

### 3–5. Print, sign, notarize, apostille (offline, real world)

The lawyer prints the PDF, signs it, takes it to a **notary** (producing the jurat + dry seal + registry numbers), and then has it **apostilled**. None of this is software — it's the real-world legal step that gives the document its weight.

### 6. Scan + upload

**Files:** `src/components/Screening/affidavitApi.ts`, `src/components/Admin/Auth/signup/affidavitScreening.tsx`

The lawyer scans the finished (apostilled) affidavit and uploads it together with their ID card photo.

- `uploadAffidavitFile()` handles the upload.
- `createAffidavitSubmission()` then `POST`s to `/affidavit_screening/submissions`.

> ⚠️ **TEMPORARY storage state — know this:** AWS **S3 upload is currently disabled**. Files are compressed and stored as **base64 data URLs directly in PostgreSQL** (in `affidavit_key` / `id_card_key`). The S3 code path still exists, commented out, and is designed to be re-enabled with a roughly one-line change in both `affidavitApi.ts` (~lines 25–29) and `affidavit_inference.rs` (~lines 274–277). Don't be confused when you see base64 blobs where you expected S3 keys.

After upload, `affidavitScreening.tsx` **polls** the submission every ~3s and renders a **live 9-item compliance checklist** (amber spinner while a field is still `null`, then green/red) plus the **seal-detection panel**. On a compliant result, the flow continues to a **face-verification** step (a headshot is extracted from the ID card via `face-api.js`, and a selfie is later attached via `PATCH .../{id}/selfie`).

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<a id="ai-screening"></a>
## 🤖 The AI Screening Layer (Gemma)

The AI engine is **shared with the Certificate of Indigency feature.** Rather than repeat it, read [`docs/INDIGENCY_SCREENING.md`](./INDIGENCY_SCREENING.md) for the deep dive on the model (Gemma-4-E2B-IT, ONNX Q4, three graphs, image patching, KV cache, the background worker, and how to download the ~3.7 GB model files, which are gitignored). Here is **only what is affidavit-specific.**

| Aspect | Affidavit specifics | File |
|---|---|---|
| **Model** | Gemma-4-E2B-IT, ONNX Q4, CPU-only, on-device. `ml_model_version = 'gemma-4-e2b-it'`. | `src-rust/src/components/services/screening_inference.rs` |
| **Prompt** | `AFFIDAVIT_OCR_INSTRUCTION` — asks the model to decide *real completed affidavit* vs *blank/template*, and to mark **9 boolean fields** true only when real filled-in content is visible. Returns strict JSON. | `screening_inference.rs:~98` |
| **9 compliance fields** | `opening_declaration`, `clause_1_identity`, `clause_2_standing`, `clause_3_purpose`, `clause_4_oath`, `closing`, `signature_block`, `notary_jurat`, `notary_registry`. | `affidavit_inference.rs:23` (`ComplianceFields`) |
| **Label logic** | All 9 true → `affidavit_compliant`. All 9 false + illegibility/incompleteness markers → `affidavit_unreadable` (ask the lawyer to rescan). Otherwise → `affidavit_non_compliant` (lists missing fields). | `affidavit_inference.rs:run_affidavit_screening` (~`:250`) |
| **Anti-hallucination guards** | If the model says `observed="template"`, or detects placeholder markers like `[NAME]`/`[DATE]`, or detects "cropped/partial/cut off" → **all 9 fields forced false.** Mirrors `guard_label()` from the indigency feature. | `affidavit_inference.rs:extract_compliance_fields` (~`:413`) |
| **Image enhancement fallback** | Tries the original scan first; if `< 5` fields pass or the reason sounds unreadable, applies **Otsu binarization** (`enhance_for_text_ocr`) and re-runs, keeping the better result. | `screening_inference.rs` (`enhance_for_text_ocr`, ~`:704`) |
| **Embossed dry-seal detector** | Affidavit-only. `enhance_for_dry_seal()` emboss-filters the image, then `detect_notary_seal_in_embossed()` does a Hough-like circular search in the **lower-left ROI**. Returns `Detected` / `Uncertain` / `NotDetected` + confidence. **Non-fatal** — failure here does not block screening (some notaries use ink, not embossed seals). Stored under `compliance_fields._seal_detection`. | `screening_inference.rs` (~`:519`–`:689`) |

### The background worker

**File:** `src-rust/src/components/services/affidavit_processor.rs`

- Polls the DB every `AFFIDAVIT_WORKER_POLL_MS` (default **2000ms**) using `SELECT ... FOR UPDATE SKIP LOCKED` (safe concurrent dequeue).
- **`MAX_CONCURRENCY = 1`** — hardcoded after load. CPU ONNX inference is single-threaded; raising this starves the tokio pool. **Do not "optimize" this away.**
- Per submission: marks `running` (writes all 9 fields as `null` so the UI shows amber spinners) → runs screening with a timeout (`AFFIDAVIT_INFERENCE_TIMEOUT_SECS`, default **240s**) → on success writes `completed` + label + confidence + fields + seal result; on error/timeout writes `failed` + `processing_error`.

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<a id="superadmin"></a>
## 🧑‍⚖️ The Human-in-the-Loop (Super Admin / Paralegal Review)

**Backend:** `src-rust/src/components/api/lawyer_onboarding.rs` · **Frontend:** `src/components/SuperAdmin/LawyerOnboarding/LawyerReviewDetail.tsx`

The reviewer — Super Admin or Paralegal — sees a queue of lawyers (`GET /api/superadmin/lawyers`) joined with each lawyer's latest affidavit submission, and a detail page showing: the affidavit scan, the ID card, the **9-field AI checklist**, the **seal-detection result**, the extracted headshot, and the selfie. Then they decide:

| Action | Endpoint | Effect |
|---|---|---|
| **Approve** | `POST /api/superadmin/lawyers/{npub}/approve` | `users.approval_status = 'approved'`, `reviewed_at = NOW()`, and a **lawyer badge** is generated best-effort (`services::badge_issuance::attempt_account_badge` → `account_badges` table). |
| **Reject** | `POST /api/superadmin/lawyers/{npub}/reject` | `users.approval_status = 'rejected'`, stores `rejection_feedback`, `reviewed_at = NOW()`. |
| **Delete** | `DELETE /api/superadmin/lawyers/{npub}/delete` | Removes the lawyer. |

> 🔒 The `/superadmin/lawyers/*` scope is **not** gated by a plain `require_super_admin(&req)` role check. It's wrapped with `require_tab_lawyers`, the tab-authorization middleware that consults the `persona_tab_permissions` matrix (`authentication::tab_guard::tab_decision`). Super Admin is unconditionally granted (anti-lockout), and **Paralegal is a genuine, independently-eligible reviewer role under the same guard** — not merely a label standing in for Super Admin — because `lawyers` sits inside the code-defined `TAB_ELIGIBILITY` ceiling for both roles (see root `CLAUDE.md` → "Admin dashboard and tab permissions"). Whether a given Paralegal account can actually reach this queue still depends on the matrix's current configuration for that role, which a Super Admin can restrict per-persona from `/superadmin/permissions`. The affidavit-submission endpoints themselves are **unauthenticated** on purpose (they're part of the pre-login signup flow) — authorization happens here, at the review layer.

For what happens to the badge after approval and how MIL - Offline consumes it, see the doc `../badges/lawyer-badge-architecture.md`. For the lawyer login / `needs_verification` status, see `../historical_docs/AUTO_DRAFTER_AUTH.md`.

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<a id="architecture"></a>
## 🏗️ Key Files & Architecture

| Layer | File | Role |
|---|---|---|
| Frontend — generate PDF | `src/components/Admin/Auth/signup/affidavitGeneration.tsx` | Form + client-side jsPDF affidavit generation |
| Frontend — upload + poll | `src/components/Admin/Auth/signup/affidavitScreening.tsx` | Polls submission, renders 9-field checklist + seal panel, face extraction |
| Frontend — API client | `src/components/Screening/affidavitApi.ts` | `uploadAffidavitFile`, `createAffidavitSubmission`, `list/getAffidavitSubmission` |
| Frontend — Super Admin | `src/components/SuperAdmin/LawyerOnboarding/LawyerReviewDetail.tsx` | Human review UI |
| Backend — submit API | `src-rust/src/components/api/affidavit_screening.rs` | `POST/GET /affidavit_screening/submissions`, selfie PATCH |
| Backend — onboarding API | `src-rust/src/components/api/lawyer_onboarding.rs` | `list_pending`, `get_detail`, `approve_lawyer`, `reject_lawyer`, `delete_lawyer` |
| Backend — inference engine | `src-rust/src/components/services/screening_inference.rs` | Gemma ONNX, prompts, seal detection, image enhancement |
| Backend — compliance logic | `src-rust/src/components/services/affidavit_inference.rs` | `ComplianceFields`, label derivation, hallucination guards |
| Backend — worker | `src-rust/src/components/services/affidavit_processor.rs` | Background polling/processing loop |
| Backend — routes | `src-rust/src/main.rs` | Route registration (lines ~226–271) |
| DB schema | `webrtc/db/affidavit_screening.sql` (+ `db/dump.sql`) | `affidavit_screening_submissions` table |

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<a id="data"></a>
## 🗄️ Database & API Reference

### Table: `affidavit_screening_submissions`

```sql
id                        bigint PRIMARY KEY
lawyer_id                 integer        -- FK → users(id), NULLable (NULL during pre-login signup)
affidavit_key             text NOT NULL  -- S3 path OR base64 data URL (S3 currently disabled)
id_card_key               text NOT NULL  -- S3 path OR base64 data URL
full_name                 text NOT NULL
country                   text NOT NULL  -- free-text, NOT verified  ← relevant to your task
address                   text NOT NULL
lawyer_registry_website   text NOT NULL  -- free-text URL, NOT validated  ← relevant to your task
status                    varchar(20) DEFAULT 'pending'   -- pending | approved | rejected (human decision)
reviewer_notes            text
classification_label      varchar(100)   -- affidavit_compliant | _non_compliant | _unreadable | unknown
classification_confidence float8         -- 0.0–1.0
compliance_fields         jsonb          -- the 9 booleans + _seal_detection
ml_model_version          varchar(100)   -- 'gemma-4-e2b-it'
processing_state          varchar(20) DEFAULT 'queued'    -- queued | running | completed | failed (AI pipeline)
processing_error          text
selfie_key                text
created_at / updated_at   timestamp
```

> ⚠️ **Two different status columns — don't confuse them.** `processing_state` tracks the **AI pipeline** (queued→running→completed/failed). `status` tracks the **human decision** (pending→approved/rejected). The lawyer's `users.approval_status` is the source of truth for whether they can actually practice on the platform.

### Endpoints

| Method | Path | Purpose | Auth |
|---|---|---|---|
| `POST` | `/affidavit_screening/submissions` | Create a submission (enqueues AI screening) | none (signup) |
| `GET` | `/affidavit_screening/submissions?npub=&status=` | List a lawyer's submissions | none |
| `GET` | `/affidavit_screening/submissions/{id}` | Fetch one (used by polling) | none |
| `PATCH` | `/affidavit_screening/submissions/{id}/selfie` | Attach selfie after face verification | none |
| `GET` | `/api/superadmin/lawyers` | Review queue (lawyers + latest affidavit) | Super Admin or Paralegal (`require_tab_lawyers`) |
| `GET` | `/api/superadmin/lawyers/{npub}` | Review detail | Super Admin or Paralegal (`require_tab_lawyers`) |
| `POST` | `/api/superadmin/lawyers/{npub}/approve` | Approve + generate badge | Super Admin or Paralegal (`require_tab_lawyers`) |
| `POST` | `/api/superadmin/lawyers/{npub}/reject` | Reject with feedback | Super Admin or Paralegal (`require_tab_lawyers`) |

> 💡 Error responses follow the mandatory shape `{ "error", "code", "details" }` — see `.github/instructions/error-handling.instructions.md` before editing any backend or frontend code.

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<a id="your-task"></a>
## 🚧 YOUR TASK: Global / International Verification

This is the **unfinished work** you're picking up. Read this section most carefully.

### What is COMPLETE today

The **Philippine path is done and production-ready**: affidavit generation, scan upload, AI compliance screening (9 fields + seal detection), the polling UI, the Super Admin/Paralegal review/approve/reject flow, and badge generation all work.

### What is UNFINISHED / why it's "Philippine-only"

The system **collects** international intent but does **not yet verify** it. Specifically:

1. **`country` and `lawyer_registry_website` are collected but never verified.** They are free-text columns. Nothing fetches the registry URL, validates it, or confirms the lawyer is listed there. A lawyer from any of the 195 countries can submit; the system treats them all with the same Philippine-shaped affidavit.
2. **The affidavit template is hardcoded Philippine.** It literally says "Integrated Bar of the Philippines ID", "...verified through the registry in IBP", and "...in the Philippines" (`affidavitGeneration.tsx:368, 386, 399, 413`). A lawyer from, say, Kenya or Germany has no equivalent clause.
3. **The AI prompt is Philippine-shaped.** `AFFIDAVIT_OCR_INSTRUCTION` references the IBP card as the identity example, and the seal detector is tuned for Philippine notarial dry seals (2004 Rules on Notarial Practice).
4. **There is no country-specific branching anywhere.** No logic distinguishes "Philippine lawyer → reference IBP" from "international lawyer → reference that country's bar / apostille authenticity."
5. **No registry-lookup integration exists** for any country, including the IBP itself (the affidavit *mentions* IBP for a human to eyeball — there is no automated IBP query).

> 🧠 **The "why" behind the design.** The affidavit-based, human-in-the-loop approach was deliberately chosen *because* a global lawyer-list API doesn't exist. Your task is **not** to find such an API (there generally isn't one per country) — it's to **extend the affidavit + human-review pattern to non-Philippine jurisdictions** so a Super Admin or Paralegal reviewer can confidently approve an international lawyer. Keep the human in the loop.

### Where the work likely lands (start here)

| File | Likely change |
|---|---|
| `src/components/Admin/Auth/signup/affidavitGeneration.tsx` | Country-specific affidavit template variants (identity clause references the lawyer's own bar/registry, not hardcoded IBP; closing/jurat phrasing that isn't "...in the Philippines"). |
| `src-rust/src/components/services/screening_inference.rs` | Make `AFFIDAVIT_OCR_INSTRUCTION` country-aware (or jurisdiction-neutral) so the 9-field check doesn't assume an IBP card; consider whether the seal detector generalizes. |
| `src-rust/src/components/api/lawyer_onboarding.rs` | Surface `country` + `lawyer_registry_website` prominently to the reviewer (Super Admin or Paralegal); possibly add a registry-link checker or apostille-presence prompt. |
| `webrtc/db/affidavit_screening.sql` | Likely no schema change needed — `country` and `lawyer_registry_website` already exist; you're putting them to use. |

### How to confirm everything before you start

> ✅ **Don't trust this doc blindly — verify.** Run these to ground yourself in the *current* code (it may have moved since 2026-06-24):
> ```bash
> cd webrtc
> grep -rn "Integrated Bar of the Philippines\|in the Philippines" src/components/Admin/Auth/signup/
> grep -rn "AFFIDAVIT_OCR_INSTRUCTION\|ComplianceFields" src-rust/src/
> grep -rn "lawyer_registry_website\|country" src-rust/src/components/api/affidavit_screening.rs
> ```

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<a id="checklist"></a>
## ✅ Quick-Start Checklist

- [ ] Read this whole doc, then skim [`docs/INDIGENCY_SCREENING.md`](./INDIGENCY_SCREENING.md) (the AI engine deep-dive — affidavit screening reuses it).
- [ ] Read root `CLAUDE.md` for repo layout and the Nostr auth model. Remember: `webrtc/` is the only live app.
- [ ] Skim `../badges/lawyer-badge-architecture.md` (post-approval) and `../historical_docs/AUTO_DRAFTER_AUTH.md` (login / `needs_verification`).
- [ ] Get the Gemma model files locally (they're gitignored, ~3.7 GB) — download instructions are in `INDIGENCY_SCREENING.md`.
- [ ] Trace one submission end-to-end in code: `affidavitGeneration.tsx` → `affidavitApi.ts` → `affidavit_screening.rs` → `affidavit_processor.rs` → `affidavit_inference.rs` → `LawyerReviewDetail.tsx`.
- [ ] Confirm the "two status columns" distinction (`processing_state` vs `status` vs `users.approval_status`).
- [ ] Run the verification `grep`s above to see exactly where the Philippine hardcoding lives — that's your starting surface for international support.
- [ ] Follow the **Error Handling Contract** (`.github/instructions/error-handling.instructions.md`) and conventional commits for any change you make.

> 🙋 **When stuck:** the code at the listed file:line references is the source of truth. This doc, and any root `*.md`, can be stale — trust the code, then update this doc if you find it wrong.

<p align="right">(<a href="#readme-top">back to top</a>)</p>
