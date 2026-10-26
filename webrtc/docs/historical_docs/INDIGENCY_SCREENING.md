> **Historical.** The on-device AI screening subsystem this describes (Gemma/ONNX workers for certificates of indigency and lawyer affidavits) was removed. Lawyer identity and affidavit checks are now submitted through MoreInLaw - Offline and reviewed by people; see the repo-root `README.md` (Legal-aid screening and Roles sections). Kept only as a record of the old design.

<a id="readme-top"></a>

# MoreInLaw - Online — Certificate of Indigency AI Screening Module

On-device AI pre-screening of Philippine Certificate of Indigency documents, built into MoreInLaw - Online's Rust backend using a quantized Gemma-4-E2B-IT ONNX vision-language model running entirely on CPU. This document covers the **AI screening integration** — specifically the inference engine, background worker, REST API, and the frontend components that interact with it.

> 📌 **Commit reference:** All code described in this document was merged on **April 15, 2026** on the `ralph-dev` branch.
> Full commit history: `https://github.com/main-dev-gh/MIL-Online/commits/ralph-dev/`

> ⚠️ **Scope note:** This README covers only the screening-related parts of the project: the Rust inference backend (`src-rust/src/components/services/`), the screening REST API (`src-rust/src/components/api/screening.rs`), and the frontend screening pages (`src/components/Screening/`). The full MoreInLaw - Online application contains additional features not documented here.
>
> **Migration target:** This document is specifically written to guide replication of this feature into **MoreInLaw - Offline** (Tauri v2 + Rust + React/TypeScript for Android). See [How to Replicate in MoreInLaw - Offline](#replicate).

## 📑 Table of Contents
<ol>
  <li><a href="#about">📘 Feature Overview</a></li>
  <li><a href="#ai-system">🤖 AI System Explained</a></li>
  <li><a href="#model-download">⬇️ Downloading the Model Files</a></li>
  <li><a href="#architecture">🏗️ Key Files & Architecture</a></li>
  <li><a href="#math">📐 Critical Math & Logic</a></li>
  <li><a href="#replicate">🚀 How to Replicate in MoreInLaw - Offline</a></li>
  <li><a href="#comment-gaps">💬 Code Comment Gaps</a></li>
</ol>



<a id="about"></a>
## 📘 Feature Overview

When a client submits a document for legal assistance in MoreInLaw - Online, a lawyer must manually verify it is a genuine Philippine **Certificate of Indigency** (Sertipiko ng Pagiging Mahirap) — a Barangay-issued document certifying the holder is indigent. This module automates that pre-check.

**What it does:**

1. Client uploads a scanned document image via the web app.
2. The image is stored in AWS S3 under a `pro-bono-uploads/` key.
3. A background Rust worker picks up the queued submission, fetches the image via a presigned S3 URL, and runs it through a local vision-language model (no external AI API).
4. The model reads the document title, identifies whether it is a Certificate of Indigency, and returns a structured JSON result with a label, confidence score, and the exact title text it read.
5. A Rust post-processing guard (`guard_label`) validates the model output against known keywords as a safety net against hallucination.
6. The result is written back to the `screening_submissions` table. The lawyer's queue page displays a colour-coded AI badge (green = likely valid, red = likely invalid, yellow = uncertain).
7. The lawyer makes the final approve/reject decision.

**Flow:**

```text
Client uploads image
        │
        ▼
POST /api/pro_bono_upload → S3 presigned PUT URL
        │  browser PUT direct to S3
        ▼
POST /screening/submissions  (certificate_key stored, processing_state = 'queued')
        │
        ▼
Background worker polls DB (every 2s, FOR UPDATE SKIP LOCKED)
        │
        ├── presign S3 GET URL
        ├── download image bytes
        ├── vision encoder  → 140 image feature vectors
        ├── embed prompt tokens
        ├── inject image vectors at IMAGE_TOKEN_ID positions
        ├── prefill decoder pass
        └── autoregressive decode → JSON output
                │
                ▼
        guard_label() keyword check
                │
                ▼
        UPDATE screening_submissions  (processing_state = 'completed', label, confidence)
                │
                ▼
GET /screening/submissions → lawyer queue page shows AI badge
```

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<a id="ai-system"></a>
## 🤖 AI System Explained

### Model

| Property | Value |
|---|---|
| Model | Gemma-4-E2B-IT (2B parameters, instruction-tuned) |
| Format | ONNX Q4 quantized — 3 separate graphs |
| Source | `gemma4-e2b-onnx-q4/` local directory (not committed — gitignored) |
| Runtime | `ort` crate v2.0.0-rc.12 with `load-dynamic` feature |
| Execution | CPU only (no GPU, no XNNPACK) |
| Library | `libonnxruntime.so` loaded at runtime via `ORT_DYLIB_PATH` env var |

### Three ONNX Graphs

| Graph file | Role |
|---|---|
| `onnx/vision_encoder_q4.onnx` | Takes pixel patches → outputs 140 image feature vectors `[140, 1536]` |
| `onnx/embed_tokens_q4.onnx` | Takes token IDs → outputs `inputs_embeds` + `per_layer_inputs` |
| `onnx/decoder_model_merged_q4.onnx` | Transformer decoder with KV-cache; handles both prefill and autoregressive steps |

### Frontend Flow (`src/components/Screening/`)

```text
CertificateScreeningPage.tsx
  │  user selects image file + picks lawyer from dropdown
  │
  ▼
uploadScreeningImage()          ← screeningApi.ts
  │  POST /api/pro_bono_upload  → gets presigned S3 PUT URL + file_key
  │  axios.put(url, file)       → uploads directly to S3
  │
  ▼
createScreeningSubmission()     ← screeningApi.ts
  │  POST /screening/submissions  { lawyer_id, certificate_key }
  │
  ▼
Polling interval (30s)
  │  GET /screening/submissions?role=client
  │
  ▼
AI badge rendered via getAiDisplayCompact()  ← aiClassificationDisplay.ts
  (green / red / yellow depending on label + confidence)
```

### Backend Flow (`src-rust/src/components/services/`)

```text
screening_processor.rs — worker_loop()
  │  polls every POLL_MS (default 2000ms)
  │
  ▼
dequeue_and_process()
  │  SELECT ... FOR UPDATE SKIP LOCKED  (safe concurrent dequeue)
  │
  ▼
process_one()
  │  UPDATE processing_state = 'running'
  │  presign_document_key()  → S3 GET URL
  │  classify_certificate()  → calls screening_inference.rs
  │
  ▼
screening_inference.rs — run_inference_sync()
  │
  ├── preprocess_image()         resize → 480×672, extract 1260 patches (HWC order)
  ├── run_vision_encoder()       pixel patches → image_features [140, 1536]
  ├── run_embed()                prompt token IDs → inputs_embeds
  ├── inject_image_features()    replace IMAGE_TOKEN_ID slots with image_features
  ├── run_decoder() × 1          prefill pass → first token logits
  └── autoregressive loop        run_decoder() per token until EOS or MAX_GEN_TOKENS
        │
        ▼
  parse_outcome()    extract JSON from raw text
        │
        ▼
  guard_label()      keyword safety check → may override label
        │
        ▼
  InferenceOutcome { observed, label, confidence, reason }
  │
  ▼
write_success()
  UPDATE processing_state='completed', classification_label, classification_confidence
```

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<a id="model-download"></a>
## ⬇️ Downloading the Model Files

The model files are **not committed** to the repository (~3.73 GB total). You must download them manually from HuggingFace before running the backend.

**Source:** `https://huggingface.co/onnx-community/gemma-4-E2B-it-ONNX`

Run the following from the workspace root (`webrtc/`):

```bash
BASE="https://huggingface.co/onnx-community/gemma-4-E2B-it-ONNX/resolve/main"
DIR="src-rust/models/gemma4-e2b-onnx-q4"

mkdir -p "$DIR/onnx"

# Config files
wget -O "$DIR/config.json"              "$BASE/config.json"
wget -O "$DIR/generation_config.json"   "$BASE/generation_config.json"
wget -O "$DIR/preprocessor_config.json" "$BASE/preprocessor_config.json"
wget -O "$DIR/processor_config.json"    "$BASE/processor_config.json"
wget -O "$DIR/tokenizer.json"           "$BASE/tokenizer.json"
wget -O "$DIR/tokenizer_config.json"    "$BASE/tokenizer_config.json"
wget -O "$DIR/chat_template.jinja"      "$BASE/chat_template.jinja"

# ONNX model files (large — -c flag allows resuming interrupted downloads)
wget -c -O "$DIR/onnx/vision_encoder_q4.onnx"             "$BASE/onnx/vision_encoder_q4.onnx"
wget -c -O "$DIR/onnx/vision_encoder_q4.onnx_data"         "$BASE/onnx/vision_encoder_q4.onnx_data"
wget -c -O "$DIR/onnx/embed_tokens_q4.onnx"                "$BASE/onnx/embed_tokens_q4.onnx"
wget -c -O "$DIR/onnx/embed_tokens_q4.onnx_data"           "$BASE/onnx/embed_tokens_q4.onnx_data"
wget -c -O "$DIR/onnx/decoder_model_merged_q4.onnx"        "$BASE/onnx/decoder_model_merged_q4.onnx"
wget -c -O "$DIR/onnx/decoder_model_merged_q4.onnx_data"   "$BASE/onnx/decoder_model_merged_q4.onnx_data"
```

> ⚠️ Do **not** download any `audio_encoder_*` files — they are not needed for image document scanning.

**Expected local structure after download:**

```text
src-rust/models/gemma4-e2b-onnx-q4/
├── config.json
├── generation_config.json
├── preprocessor_config.json
├── processor_config.json           ← distinct from preprocessor_config.json, both required
├── tokenizer.json
├── tokenizer_config.json
├── chat_template.jinja             ← required for structured JSON output
└── onnx/
    ├── vision_encoder_q4.onnx          (200 kB)
    ├── vision_encoder_q4.onnx_data     (112 MB)
    ├── embed_tokens_q4.onnx            (5 kB)
    ├── embed_tokens_q4.onnx_data       (1.76 GB)   ← heaviest
    ├── decoder_model_merged_q4.onnx    (648 kB)
    └── decoder_model_merged_q4.onnx_data (1.86 GB) ← heaviest
```

`src-rust/models/` is already in `.gitignore` — do not commit these files.

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<a id="architecture"></a>
## 🏗️ Key Files & Architecture

### Backend — Rust

| File | File Path | Responsibility |
|---|---|---|
| `screening_inference.rs` | `webrtc/src-rust/src/components/services/screening_inference.rs` | Core ONNX pipeline: image preprocess, vision encoder, token embed, KV-cache decoder, `guard_label`, JSON parse |
| `screening_processor.rs` | `webrtc/src-rust/src/components/services/screening_processor.rs` | Background worker: polls DB, presigns S3 URL, calls inference, writes results |
| `screening.rs` (api) | `webrtc/src-rust/src/components/api/screening.rs` | REST handlers: `POST /screening/submissions`, `GET /screening/submissions`, `POST /screening/submissions/{id}/decision` |
| `screening.rs` (structs) | `webrtc/src-rust/src/components/structs/screening.rs` | `ScreeningSubmission`, `CreateSubmissionRequest`, `UpdateDecisionRequest`, `ListSubmissionsQuery` |
| `aws.rs` | `webrtc/src-rust/src/components/api/aws.rs` | `presign_document_key()` shared helper — generates S3 GET presigned URL for the worker |
| `main.rs` | `webrtc/src-rust/src/main.rs` | Startup: loads ONNX model, starts worker, registers 3 routes |
| `mod.rs` (services) | `webrtc/src-rust/src/components/services/mod.rs` | Module declaration for `services` directory |

### Frontend — React/TypeScript

| File | File Path | Responsibility |
|---|---|---|
| `aiClassificationDisplay.ts` | `webrtc/src/components/Screening/aiClassificationDisplay.ts` | `getAiDisplay()` and `getAiDisplayCompact()` — confidence-aware Bootstrap badge color logic |
| `CertificateScreeningPage.tsx` | `webrtc/src/components/Screening/CertificateScreeningPage.tsx` | Client-facing page: file picker, lawyer dropdown (Nostr-enriched), submit, submission list with AI badges |
| `LawyerScreeningQueuePage.tsx` | `webrtc/src/components/Screening/LawyerScreeningQueuePage.tsx` | Lawyer-facing queue: AI pre-screening panel per card, open document, approve/reject decision |
| `screeningApi.ts` | `webrtc/src/components/Screening/screeningApi.ts` | API calls: upload, create submission, list submissions, update decision, fetch lawyers |
| `types.ts` | `webrtc/src/components/Screening/types.ts` | `ScreeningSubmission`, `CreateSubmissionRequest`, `UpdateDecisionRequest`, `LawyerOption` interfaces |

### Database

| Object | Details |
|---|---|
| Table | `public.screening_submissions` |
| Schema file | `webrtc/db/dump.sql` — idempotent `CREATE TABLE IF NOT EXISTS` block at end of file |
| Key columns | `certificate_key TEXT`, `processing_state VARCHAR(20)`, `classification_label VARCHAR(100)`, `classification_confidence FLOAT8`, `processing_error TEXT`, `ml_model_version VARCHAR(100)` |
| Processing states | `queued` → `running` → `completed` / `failed` |
| Indexes | `(lawyer_id, status, created_at DESC)`, `(client_id, created_at DESC)`, `(processing_state, created_at)` |

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<a id="math"></a>
## 📐 Critical Math & Logic

This section is the most important for replication. Do not change these values without re-verifying against the ONNX model files.

### Image Preprocessing

The image is resized to exactly **480 × 672 pixels (W × H)** using Lanczos3 resampling, then divided into non-overlapping 16×16 patches:

$$PX = \frac{480}{16} = 30 \quad PY = \frac{672}{16} = 42 \quad NP = 30 \times 42 = 1260 \text{ patches}$$

Each patch is flattened in **HWC order** (row → column → RGB channel). This is critical — CHW order (channels first) produces scrambled image features and the model cannot read the document. The output tensor shape is `[1, 1260, 768]` (1 batch, 1260 patches, 16×16×3 = 768 values each).

Position IDs are `[row_index, col_index]` for each patch, shape `[1, 1260, 2]`.

**Why 480×672?** These dimensions produce exactly 1260 patches, which after the vision encoder's internal pooling produce the expected number of feature vectors.

### IMAGE_SEQ_LEN = 140 (not 280)

`processor_config.json` in the HuggingFace model directory states `image_seq_length: 280`. **Do not use 280.** The Q4-quantized ONNX vision encoder applies an internal average pool that reduces 1260 patches to exactly **140 feature vectors** (shape `[140, 1536]`). This was confirmed by a runtime shape log:

```
INFO [screening] vision encoder image_features shape: [140, 1536]
```

Using 280 `IMAGE_TOKEN_ID` slots in the prompt will cause a runtime crash: `"more IMAGE_TOKEN_ID slots than image_features rows (140)"`.

### Prompt Layout

```
[BOS=2] [TURN_USER × 9 tokens] [IMAGE_TOKEN_ID=258880 × 140] [INSTRUCTION tokens] [TURN_MODEL × 17 tokens]
```

`TURN_USER` and `TURN_MODEL` are pre-verified token ID sequences for Gemma-4's chat template:

```rust
// <start_of_turn>user\n  (tokenized with add_special_tokens=false)
TURN_USER:  [236820, 3041, 236779, 1340, 236779, 887, 236813, 2364, 107]

// <end_of_turn>\n<start_of_turn>model\n
TURN_MODEL: [236820, 643, 236779, 1340, 236779, 887, 236813, 107,
             236820, 3041, 236779, 1340, 236779, 887, 236813, 4368, 107]
```

**Do not re-tokenize these** — they must be hardcoded exactly as above. Tokenizing the turn markers as part of a string produces different results. They were verified by running the HuggingFace tokenizer in Python with `add_special_tokens=False`.

### Image Feature Injection

After `embed_tokens` runs on the full prompt (including placeholder `IMAGE_TOKEN_ID` tokens), the embedding rows at those positions are **overwritten in-place** with the 140 feature vectors from the vision encoder:

```
inputs_embeds[0, i, :] = image_features[feat_idx, :]
  for each position i where prompt_ids[i] == IMAGE_TOKEN_ID
```

This is the standard Gemma-4 multimodal injection mechanism.

### KV Cache

The KV cache is a `Vec<(ArrayD<f32>, ArrayD<f32>)>` with 15 entries (one per decoder layer). Initial shape is `[1, 1, 0, d]` where `d` varies by layer:

| Layers | Head dim `d` |
|---|---|
| 0–3, 5–8, 10–13 | 256 |
| 4, 9, 14 | 512 |

The `0` in dimension 2 means "empty sequence" at the start of prefill. After each decoder step, the `present.{layer}.key/value` outputs are used as the new cache for the next step.

### Classification Logic — `guard_label()`

The model output is parsed as JSON:

```json
{ "observed": "<title text>", "label": "<label>", "confidence": 0.9, "reason": "<text>" }
```

Valid labels are `"certificate_of_indigency"` and `"not_certificate_of_indigency"`. After parsing, `guard_label()` applies a keyword safety check:

```
IF label == "certificate_of_indigency"
AND observed (lowercased) does NOT contain any of:
    "indigency", "mahirap", "sertipiko"
THEN override:
    label      = "not_certificate_of_indigency"
    confidence = 0.95
    reason     = "Rule override: observed '<text>' does not match keywords"
```

**Why this guard exists:** Small quantized models (2B q4) tend to echo positive class names from the instruction text, especially when given a non-document image (e.g., a profile photo). The guard catches cases where the model outputs `certificate_of_indigency` but the `observed` field shows it did not actually read a matching document title.

**Why those three keywords:** They are the only title-level terms that appear on a genuine Certificate of Indigency. Any other document that *mentions* indigency in its body text (e.g., an affidavit about an indigent person) will not have these words as its title — so the guard correctly rejects it.

### Frontend Badge Thresholds

Defined in `aiClassificationDisplay.ts`. The threshold is **0.8 (80% confidence)**:

| Label | Confidence | Badge color | Message |
|---|---|---|---|
| `certificate_of_indigency` | ≥ 0.8 | `success` (green) | ✓ Likely a Certificate of Indigency |
| `certificate_of_indigency` | < 0.8 | `warning` (yellow) | ~ Possibly a Certificate — review carefully |
| `not_certificate_of_indigency` | ≥ 0.8 | `danger` (red) | ✗ Likely NOT a Certificate of Indigency |
| `not_certificate_of_indigency` | < 0.8 | `warning` (yellow) | ~ Uncertain — manual review required |

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<a id="replicate"></a>
## 🚀 How to Replicate in MoreInLaw - Offline

MoreInLaw - Offline uses Tauri v2 + Rust (`src-tauri/src/`) + React/TypeScript (`src/`). The inference logic maps directly — the main differences are how the model is loaded, how results are delivered to the frontend, and that there is no HTTP server or PostgreSQL.

### Step 1 — Copy the inference core

Copy `screening_inference.rs` into MoreInLaw - Offline's Rust backend at `src-tauri/src/screening/`. The following need **no changes**:
- `preprocess_image()` — image patch extraction logic
- `run_vision_encoder()`, `run_embed()`, `inject_image_features()`
- `run_decoder()`, `argmax_last_logit()`, `init_empty_kv_cache()`
- `parse_outcome()`, `guard_label()`
- All constants: `IMAGE_TOKEN_ID`, `IMAGE_SEQ_LEN`, `TURN_USER`, `TURN_MODEL`, `KV_HEAD_DIMS`, `IMG_W`, `IMG_H`, `PATCH`, `NP`, `NUM_LAYERS`

**Changes required:**
- Remove `reqwest::get()` — in MoreInLaw - Offline, the image is a local file path picked by the user. Replace the HTTP download with `std::fs::read(&image_path)`.
- Replace `tokio::task::spawn_blocking` with a plain synchronous Tauri command (or keep blocking but wrap in Tauri's async command pattern).
- Remove `tracing::info!` — use `println!` or MoreInLaw - Offline's existing logging approach.

### Step 2 — Add the ONNX dependencies

In `src-tauri/Cargo.toml`, add:

```toml
ort = { version = "2.0.0-rc.12", features = ["load-dynamic"] }
tokenizers = { version = "0.21", default-features = false, features = ["onig"] }
ndarray = "0.17"
```

> ⚠️ `load-dynamic` means `libonnxruntime.so` is **not linked at compile time** — it is loaded at runtime. On Android this is placed in `jniLibs/` (as MoreInLaw - Offline already does). On desktop, set `ORT_DYLIB_PATH` in the environment.

### Step 3 — Expose as a Tauri command

Replace the `InferenceClient` trait and `GemmaOnnxClient` struct with a Tauri command:

```rust
// src-tauri/src/screening/commands.rs
#[tauri::command]
pub async fn classify_certificate(image_path: String, model_dir: String)
-> Result<InferenceOutcome, String> {
    let img_bytes = std::fs::read(&image_path)
        .map_err(|e| e.to_string())?;
    let sessions = load_sessions(&model_dir)?;   // same as GemmaOnnxClient::load_from_dir()
    let prompt_ids = build_prompt_ids(&sessions);
    tokio::task::spawn_blocking(move || {
        run_inference_sync(&sessions, &prompt_ids, &img_bytes)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
```

Register in `tauri::Builder`:

```rust
.invoke_handler(tauri::generate_handler![classify_certificate])
```

### Step 4 — Model files

Place the same 3 ONNX files + `tokenizer.json` in the model directory:

```text
src-tauri/models/gemma4-e2b-onnx-q4/
├── tokenizer.json
└── onnx/
    ├── vision_encoder_q4.onnx
    ├── embed_tokens_q4.onnx
    └── decoder_model_merged_q4.onnx
```

For Android, these need to be either:
- Bundled in the APK assets (large — ~2-3GB total)
- Downloaded on first launch (same pattern as MoreInLaw - Offline's existing `MainActivity.kt` model downloader)

### Step 5 — Frontend

Copy `aiClassificationDisplay.ts` unchanged — no dependencies specific to MoreInLaw - Online.

Replace `screeningApi.ts` with a direct Tauri invoke:

```typescript
import { invoke } from "@tauri-apps/api/core";
import { InferenceOutcome } from "./types";

export async function classifyCertificate(imagePath: string): Promise<InferenceOutcome> {
  return await invoke<InferenceOutcome>("classify_certificate", {
    imagePath,
    modelDir: "models/gemma4-e2b-onnx-q4",
  });
}
```

Replace the file upload step with a local file picker using `@tauri-apps/plugin-dialog`:

```typescript
import { open } from "@tauri-apps/plugin-dialog";
const imagePath = await open({ filters: [{ name: "Image", extensions: ["jpg", "jpeg", "png"] }] });
```

### Step 6 — Remove server-side concerns

The following are **MoreInLaw - Online only** and **not needed** in MoreInLaw - Offline:
- `screening_processor.rs` (background worker) — no DB polling needed; call inference directly on user action
- `screening.rs` (REST API) — no HTTP server
- `screening.rs` (structs) — replace with local TypeScript types
- AWS S3 presigning — images are local files
- PostgreSQL `screening_submissions` table — no DB; store results in local state or SQLite if persistence needed

### Environment Variables (MoreInLaw - Online reference)

```env
SCREENING_MODEL_DIR=/absolute/path/to/gemma4-e2b-onnx-q4
ORT_DYLIB_PATH=/path/to/libonnxruntime.so
SCREENING_WORKER_POLL_MS=2000        # optional, default 2000
SCREENING_INFERENCE_TIMEOUT_SECS=90  # optional, default 90
SCREENING_MAX_CONCURRENCY=1          # do not increase — CPU inference is single-threaded
```

<p align="right">(<a href="#readme-top">back to top</a>)</p>



<a id="comment-gaps"></a>
## 💬 Code Comment Gaps

The following files need better inline comments before this feature is considered fully documented.

| File | File Path | Specific Gaps |
|---|---|---|
| `screening_inference.rs` | `webrtc/src-rust/src/components/services/screening_inference.rs` | **`IMAGE_SEQ_LEN=140`**: comment exists but should explicitly state the q4 ONNX encoder's internal pooling halves 280→140; warn that `processor_config.json` value of 280 is for the non-quantized HF model and must not be used. **`TURN_USER`/`TURN_MODEL` arrays**: magic token IDs with no derivation note — should document they are `<start_of_turn>user\n` and `<end_of_turn>\n<start_of_turn>model\n` tokenized in Python with `add_special_tokens=False`. **Patch math**: no comment on why 480×672 was chosen (the only W×H that yields a whole number of 16×16 patches fitting the model's expected ratio). **`guard_label` keyword list**: no rationale for `"indigency"`, `"mahirap"`, `"sertipiko"` — should note these are title-level keywords only; body text mentions of indigency in other document types must not trigger a positive label. **KV cache shape `[1,1,0,d]`**: the `0` in dimension 2 means "empty sequence length at prefill start" — document this explicitly. |
| `screening_processor.rs` | `webrtc/src-rust/src/components/services/screening_processor.rs` | **`FOR UPDATE SKIP LOCKED`**: no comment — should explain this is PostgreSQL's concurrency-safe dequeue pattern; without it two worker instances would pick the same row. **`MAX_CONCURRENCY=1`**: no note that CPU ONNX inference must not be parallelised — increasing this starves the tokio thread pool and produces unpredictable latency. |
| `screeningApi.ts` | `webrtc/src/components/Screening/screeningApi.ts` | **`uploadScreeningImage()`** calls `/api/pro_bono_upload` with no inline note — should document this deliberately reuses the pro-bono S3 bucket/path as a shortcut, and that a dedicated `/api/screening_upload` endpoint should be created before production. |

<p align="right">(<a href="#readme-top">back to top</a>)</p>
