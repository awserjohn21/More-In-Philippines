> **Historical.** The on-device AI screening subsystem this describes (Gemma/ONNX workers for certificates of indigency and lawyer affidavits) was removed. Lawyer identity and affidavit checks are now submitted through MoreInLaw - Offline and reviewed by people; see the repo-root `README.md` (Legal-aid screening and Roles sections). Kept only as a record of the old design.

# Certificate of Indigency Screening

> **Single source of truth** for understanding and replicating the Certificate of Indigency (COI) screening feature across platforms.

---

## 1. Overview

The Certificate of Indigency Screening feature verifies whether a client's uploaded document is a genuine Certificate of Indigency, as a prerequisite to receiving pro bono legal services.

A Gemma 4 ONNX vision model classifies the uploaded image automatically. A lawyer then reviews the AI result and makes the final approval or rejection decision.

---

## 2. Role Model Difference: Web vs Mobile

| Dimension | Web (MoreInLaw - Online) | Mobile (MoreInLaw - Offline) |
|---|---|---|
| **Client submits** | Yes — client uploads document via web form | No — lawyer handles the full end-to-end flow |
| **Lawyer reviews** | Yes — lawyer receives queued submission, reviews AI result, approves or rejects | Yes — lawyer captures/uploads, AI runs locally, lawyer decides immediately |
| **Storage** | AWS S3 (`autodrafter-document` bucket, path `pro-bono-uploads/{UUID}.{ext}`) | Local Tauri v2 filesystem (persisted; no cloud storage) |
| **AI inference** | Backend Rust worker (polling, async, max 1 concurrent) | On-device Rust (synchronous per document) |
| **State machine** | `queued → running → completed / failed` (async, persisted in DB) | Inline (no queue; result available immediately after inference) |
| **Poll / refresh** | Frontend polls every 30 s for status updates | No polling needed; result is synchronous |
| **Decision endpoint** | `POST /screening/submissions/{id}/decision` | Local state mutation; no HTTP endpoint |

---

## 3. Input

### Client form fields

| Field | Type | Validation |
|---|---|---|
| Assign to Lawyer | Select (dropdown) | Must resolve to a valid integer `lawyer_id`; lawyer must exist in `users` WHERE `is_lawyer=true` |
| Certificate Image | File upload | MIME type must be `image/png` or `image/jpeg`; max size **10 MB** (`10 * 1024 * 1024` bytes) |
| Notes for reviewer | Textarea (optional) | Max 500 characters |

> **⚠ FLAG 1 — Silently dropped field:** The `note` field from the client form is accepted by `POST /screening/submissions` but is **never persisted** to the database (`screening.rs` line 50 destructures `note` from the payload and then ignores it). Only `reviewer_notes` from the lawyer's decision is ever stored. Client notes are silently dropped. This is a known backend gap — document it rather than rely on it.

### Pre-submit flow

```
1. User selects file
   → Frontend validates MIME type and size locally
   → Rejects with alert if invalid (no network call)

2. Submit button pressed
   → POST /api/pro_bono_upload  { file_type: string }
   ← { upload_url: string, file_key: string }

3. PUT upload_url  (raw file bytes, Content-Type: file.type)
   → File lands on S3

4. POST /screening/submissions
   { lawyer_id: number, certificate_key: string, note?: string }
   ← ScreeningSubmission (status: "pending", processing_state: "queued")
```

> **⚠ FLAG 2 — S3 extension quirk:** `POST /api/pro_bono_upload` maps only `"application/pdf"` to `.pdf`. All other MIME types (including `image/jpeg`, `image/png`) fall through to a `.bin` extension fallback. Certificate images are stored on S3 with `.bin` keys despite being JPEG/PNG files. This does not block the feature because S3 objects are accessed by key, not by filename extension.

### Screenshots

| Screenshot | Description |
|---|---|
| ![Client input form blank](../../../docs/features/certificate-of-indigency/coi_01_client_input_form.png) | Client upload form — lawyer selector, file upload, notes field |
| ![Client input form filled](../../../docs/features/certificate-of-indigency/1_input_filled.png) | Client upload form — lawyer selector, file upload, notes field |
| ![Submission pending](../../../docs/features/certificate-of-indigency/1_input_submission_AI_analysing.png) | Submission card in pending/queued state |

---

## 4. Process

### Backend worker configuration

```
POLL_MS          = 2,000 ms   — how often the worker checks for queued submissions
TIMEOUT_SECS     = 90 s       — inference timeout per submission
MAX_CONCURRENCY  = 1          — one submission processed at a time
```

### Processing state machine

```
queued
  │
  └─► running
          │
          ├─► completed   (label + confidence written to DB)
          └─► failed      (error message ≤ 500 chars written to DB)
```

### Worker steps per submission

```
1. SELECT ... WHERE processing_state = 'queued' FOR UPDATE SKIP LOCKED
2. UPDATE processing_state = 'running'
3. presign_document_key(certificate_key) → GET presigned URL (600 s expiry)
4. Run Gemma ONNX inference with 90 s timeout
5a. Success → processing_state = 'completed'; write classification_label + classification_confidence
5b. Failure / timeout → processing_state = 'failed'; write error string
```

### Gemma ONNX model

**Model directory** (env var `SCREENING_MODEL_DIR`, default: `models/gemma4-e2b-onnx-q4`):

```
tokenizer.json
onnx/vision_encoder_q4.onnx        — image patches → 140 × 1536 features
onnx/embed_tokens_q4.onnx           — token IDs → embeddings
onnx/decoder_model_merged_q4.onnx   — transformer decoder (KV-cache)
```

**Image preprocessing:**

| Step | Detail |
|---|---|
| Resize | 480 × 672 px (Lanczos3) |
| Color | Convert to RGB8 |
| Patch extraction | 1,260 non-overlapping 16 × 16 patches, row-major order |
| Normalization | Divide by 255.0 (no mean/std subtraction) |
| Output tensors | `pixel_values` (1, 1260, 768) · `pixel_position_ids` (1, 1260, 2) |

**Exact inference prompt** (verbatim from `screening_inference.rs` lines 65–80):

```
Examine this image.

Q1: Is this a photograph of a person, animal, or real-world scene (not a document)?
If YES → label must be "not_certificate_of_indigency".

Q2: If it is a document, read the title printed at the very top of the page.
Write that exact title in "observed".

Only use label "certificate_of_indigency" when you can clearly read the title
"Certificate of Indigency" or "Sertipiko ng Pagiging Mahirap" AND
the body text certifies the person is poor AND signed by a Punong Barangay.

Default label is "not_certificate_of_indigency" for any photo, any other
document type, or if you cannot read the title clearly.

Reply with ONLY valid JSON:
{"observed":"exact title text, or 'photo' if not a document",
 "label":"not_certificate_of_indigency",
 "confidence":0.9,
 "reason":"brief reason"}
```

**Model output fields:**

I am using these identifiers as part of my Rust backend logging.

| Field | Type | Description |
|---|---|---|
| `observed` | string | Exact title text read from document, or `"photo"` if not a document |
| `label` | string | Classification label |
| `confidence` | float 0.0–1.0 | Model confidence |
| `reason` | string | Brief textual explanation |

### Guard rule (post-inference, before DB write)

Applied in `screening_processor.rs`:

```
IF label == "certificate_of_indigency"
AND observed.to_lowercase() does NOT contain "indigency", "mahirap", or "sertipiko"
THEN:
  label      = "not_certificate_of_indigency"
  confidence = 0.95
  reason     = "Rule override: observed '{observed}' does not match Certificate of Indigency keywords"
```

This rule prevents the model from accepting a document whose title does not lexically match the expected certificate titles, regardless of model confidence.

### Label sanitization (DB write)

Applied in `screening_processor.rs` lines 175–181:

```
"certificate_of_indigency"     → stored as-is
"not_certificate_of_indigency" → stored as-is
<anything else>                → stored as "unknown"
```

**All possible `classification_label` values in the database:**
- `"certificate_of_indigency"`
- `"not_certificate_of_indigency"`
- `"unknown"` (defensive fallback for unexpected model output)

### Frontend confidence display threshold

Defined in `aiClassificationDisplay.ts`:

```
confidence >= 0.8  →  high confidence  (green chip / red chip)
confidence < 0.8   →  low confidence   (yellow/warning chip)
```

No backend approval threshold exists. Confidence is advisory only. The lawyer makes the final decision.

### Screenshots

| Screenshot | Description |
|---|---|
| ![AI running](../../../docs/features/certificate-of-indigency/queue.png) | Lawyer queue — row with AI State = Running |

---

## 5. Output

### Client view — AI classification chips (`getAiDisplayCompact`)

| Label | Confidence | Chip | Text |
|---|---|---|---|
| `certificate_of_indigency` | ≥ 0.8 | Green (success) | `✓ Verified (X%)` |
| `certificate_of_indigency` | < 0.8 | Yellow (warning) | `~ Possibly valid (X%)` |
| `not_certificate_of_indigency` | ≥ 0.8 | Red (error) | `✗ Not verified (X%)` |
| `not_certificate_of_indigency` | < 0.8 | Yellow (warning) | `~ Uncertain (X%)` |
| null / no result | — | Grey (default) | `No result` |

### Lawyer view — AI classification chips (`getAiDisplay`)

| Label | Confidence | Chip | Text |
|---|---|---|---|
| `certificate_of_indigency` | ≥ 0.8 | Green (success) | `✓ Likely a Certificate of Indigency (X% confidence)` |
| `certificate_of_indigency` | < 0.8 | Yellow (warning) | `~ Possibly a Certificate of Indigency — review carefully (X% confidence)` |
| `not_certificate_of_indigency` | ≥ 0.8 | Red (error) | `✗ Likely NOT a Certificate of Indigency (X% confidence)` |
| `not_certificate_of_indigency` | < 0.8 | Yellow (warning) | `~ Uncertain — manual review required (X% confidence)` |

### Submission status values

| Status | Set by | Meaning |
|---|---|---|
| `pending` | Backend on create | Awaiting lawyer decision (AI may still be running) |
| `approved` | Lawyer decision | Client document accepted |
| `rejected` | Lawyer decision | Client document rejected |

### Decision flow (lawyer)

```
1. Lawyer opens document
   → POST /api/get_document  { key: certificate_key }
   ← { url: presigned_get_url }  (600 s expiry)

2. Lawyer reviews AI result + document

3. Lawyer optionally adds reviewer notes (≤ 500 chars)

4. Lawyer clicks Approve or Reject
   → POST /screening/submissions/{id}/decision
     { status: "approved" | "rejected", reviewer_notes?: string }

5. Backend validates:
   - status must be "approved" or "rejected"
   - submission.status must be "pending"
   - JWT lawyer_id must match submission.lawyer_id

6. submission.status updated → client sees change on next 30 s poll
```

### Screenshots

Refer to the Queue which looks like a dashboard. From AI result to approve/reject buttons are present there. No screenshots here.

| Screenshot | Description |
|---|---|
| ![Submission AI result](../../../docs/features/certificate-of-indigency/assets/coi_03_client_submission_ai_result.png) | Client submission card — AI classification result |
| ![Submission approved](../../../docs/features/certificate-of-indigency/assets/coi_04_client_submission_approved.png) | Client submission card — approved status |
| ![Submission rejected](../../../docs/features/certificate-of-indigency/assets/coi_05_client_submission_rejected.png) | Client submission card — rejected status |
| ![Lawyer queue overview](../../../docs/features/certificate-of-indigency/assets/coi_06_lawyer_queue_overview.png) | Lawyer queue — all columns visible |
| ![Lawyer queue decision](../../../docs/features/certificate-of-indigency/assets/coi_08_lawyer_queue_decision.png) | Lawyer queue — reviewer notes + Approve/Reject buttons |
| ![Lawyer queue decided](../../../docs/features/certificate-of-indigency/assets/coi_09_lawyer_queue_decided.png) | Lawyer queue — row after decision |

---

## 6. Storage Implementation

### Web (MoreInLaw - Online) — AWS S3

| Aspect | Detail |
|---|---|
| Bucket | `autodrafter-document` |
| Upload path | `pro-bono-uploads/{UUID}.{ext}` |
| Upload method | Presigned PUT URL (direct browser-to-S3, no server proxy) |
| Download method | Presigned GET URL via `POST /api/get_document` (600 s expiry) |
| Extension | `.pdf` for PDFs; `.bin` for everything else (JPEG/PNG images land as `.bin`) |
| Access | Private bucket; all access via presigned URLs |

### Mobile (MoreInLaw - Offline) — Local Tauri v2 Filesystem

| Aspect | Detail |
|---|---|
| Storage location | Tauri v2 app data directory (persisted across sessions) |
| Upload method | File picker → copy to app data dir via `tauri-plugin-fs` |
| Download / display | Read from local path; no URL expiry |
| Extension | Preserve original extension from file picker |
| Access | App-local only; no network storage |
| Persistence | Must survive app restart; use `BaseDirectory::AppData` or `BaseDirectory::AppLocalData` |

> When replicating for MoreInLaw - Offline: replace every `POST /api/pro_bono_upload` + `PUT presigned_url` call with a `tauri-plugin-fs` copy operation. Replace every `POST /api/get_document` presigned URL lookup with a local file path read. The `certificate_key` equivalent becomes a relative path within the app data directory.

---

## 7. Replication Guide for MoreInLaw - Offline

This section describes how to port the Certificate of Indigency screening to MoreInLaw - Offline (Tauri v2, mobile, lawyer-only).

### Architecture difference summary

On MoreInLaw - Offline, the lawyer is both submitter and reviewer. There is no client-side form, no backend submission queue, and no polling. The flow is:

```
Lawyer picks image from device
  → Tauri copies file to AppData directory
  → Rust runs Gemma ONNX inference locally (same 3 ONNX sessions)
  → Result returned synchronously to frontend
  → Lawyer sees AI chip + document preview
  → Lawyer taps Approve or Reject
  → Decision persisted locally
```

### Step-by-step

**Step 1 — File acquisition**

Replace `POST /api/pro_bono_upload` + presigned PUT with:
```rust
// Tauri command
#[tauri::command]
async fn save_certificate(src_path: PathBuf, app: AppHandle) -> Result<String, String> {
    let dest_dir = app.path().app_data_dir()?.join("certificates");
    std::fs::create_dir_all(&dest_dir)?;
    let key = format!("{}.{}", Uuid::new_v4(), src_path.extension().unwrap_or_default().to_string_lossy());
    std::fs::copy(&src_path, dest_dir.join(&key))?;
    Ok(key)
}
```

**Step 2 — Inference**

Note: use our Auto and MIL - Offline Model of choice implementation

Reuse `screening_inference.rs` as a library crate. The image preprocessing pipeline and Gemma ONNX sessions are identical. Load model from:
```
<AppData>/models/gemma4-e2b-onnx-q4/
  tokenizer.json
  onnx/vision_encoder_q4.onnx
  onnx/embed_tokens_q4.onnx
  onnx/decoder_model_merged_q4.onnx
```

Apply the same guard rule post-inference (keyword check on `observed`).

**Step 3 — Local persistence**

No backend DB. Persist screening records locally:
```rust
// Minimal record
struct LocalScreeningRecord {
    id: Uuid,
    certificate_key: String,       // relative path in AppData/certificates/
    classification_label: String,
    classification_confidence: f32,
    status: String,                // "pending" | "approved" | "rejected"
    reviewer_notes: Option<String>,
    created_at: DateTime<Utc>,
}
```

Use `tauri-plugin-sql` (SQLite) or serialize to JSON in AppData. Check if PostgreSQL is an option for Tauri v2 mobile; if so, we can keep the same schema.

**Step 4 — Decision**

Replace `POST /screening/submissions/{id}/decision` with a local Tauri command that updates the record's `status` and `reviewer_notes`.

**Step 5 — Document preview**

Replace `POST /api/get_document` presigned URL with a Tauri `asset://` protocol URL or a `read_file` command returning base64. The image is served from the local AppData path — no expiry, no network.

**Step 6 — AI chip display**

Reuse `aiClassificationDisplay.ts` as-is. Both `getAiDisplay` and `getAiDisplayCompact` take `{ label, confidence }` — platform-agnostic.

---

## 8. File Reference

| File | Role |
|---|---|
| [webrtc/src/components/Screening/CertificateScreeningPage.tsx](../../../webrtc/src/components/Screening/CertificateScreeningPage.tsx) | Client upload form and submission list |
| [webrtc/src/components/Screening/LawyerScreeningQueuePage.tsx](../../../webrtc/src/components/Screening/LawyerScreeningQueuePage.tsx) | Lawyer review queue (DataGrid) |
| [webrtc/src/components/Screening/screeningApi.ts](../../../webrtc/src/components/Screening/screeningApi.ts) | API client functions (upload, submit, list, decide) |
| [webrtc/src/components/Screening/aiClassificationDisplay.ts](../../../webrtc/src/components/Screening/aiClassificationDisplay.ts) | AI chip label + color logic (`getAiDisplay`, `getAiDisplayCompact`) |
| [webrtc/src/components/Screening/types.ts](../../../webrtc/src/components/Screening/types.ts) | Shared TypeScript types (`ScreeningSubmission`, `LawyerOption`, etc.) |
| `backend/src/screening.rs` | HTTP endpoints: create, list, decision |
| `backend/src/screening_processor.rs` | Background worker: poll, dequeue, state machine, label sanitization |
| `backend/src/screening_inference.rs` | Gemma ONNX 3-session pipeline, image preprocessing, guard rule |
| `backend/src/aws.rs` | Presigned PUT (`pro_bono_upload`) and GET (`sign_url`) S3 helpers |

---

## 9. Glossary

| Term | Definition |
|---|---|
| **COI** | Certificate of Indigency — a barangay-issued document certifying that a person is indigent (poor), required for pro bono legal services |
| **Sertipiko ng Pagiging Mahirap** | Filipino equivalent title for Certificate of Indigency |
| **Punong Barangay** | Barangay captain; must sign the COI for it to be valid |
| **classification_label** | AI output stored in DB: `certificate_of_indigency`, `not_certificate_of_indigency`, or `unknown` |
| **classification_confidence** | Float 0.0–1.0 from the model; ≥ 0.8 = high confidence display |
| **processing_state** | Worker state: `queued`, `running`, `completed`, `failed` — separate from submission `status` |
| **status** | Lawyer decision: `pending`, `approved`, `rejected` |
| **guard rule** | Post-inference keyword check on `observed` field; overrides model label if keywords absent |
| **presigned URL** | Temporary signed S3 URL for direct browser upload (PUT, no expiry shown) or download (GET, 600 s expiry) |
| **SKIP LOCKED** | PostgreSQL row-level locking clause; allows safe concurrent workers without double-processing |
| **AppData** | Tauri v2 app-specific persisted directory (`BaseDirectory::AppData`); survives app restarts |

---

## 10. Developer Trainees — Testing Samples

**Use the images in this directory when testing the full INPUT → PROCESS → OUTPUT flow:**

```
MIL-Online/docs/features/certificate-of-indigency/coi-input-samples/
```

Upload the sample images through the client form at `/screening`. The directory covers all expected outcomes — valid COI, invalid document, photo, and ambiguous cases. Run through each one and confirm the AI chip, guard rule, and lawyer decision flow match the tables in Sections 3–5 of this README.
