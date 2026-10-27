# MoreInLaw - Online — Codebase Brief

> **⚠️ Outdated snapshot (2026-04-27).** This document predates several major features now documented in the repo-root `CLAUDE.md` — MLS/Marmot end-to-end encrypted chat, account badges (all roles), the paralegal role and Host Dashboard tab-permissions matrix, and GitHub-issue-based ticketing (Tech Admin and its in-app ticket board were later removed entirely). Treat this file as historical context only; **CLAUDE.md is the current source of truth.**

This file is the shared context for every future onboarding and engineering
session on MoreInLaw - Online. It is grounded in the actual files on disk as of
**2026-04-27** on branch `ralph-dev` (uncommitted changes included). It is
not a marketing document — see [README.md](README.md) for that.

> **Note for anyone reading the original onboarding brief:** that brief
> framed MoreInLaw - Online as a Tauri app with `src-tauri/src/` as the Rust
> backend. There is no Tauri in this repo. The Rust backend is Actix-web
> at `webrtc/src-rust/`, served as an HTTPS API to a browser SPA. The
> brief also said signup is a 4-step flow; the code is 5 steps. Both
> discrepancies have been resolved with the project owner.

---

## Tech Stack (confirmed from code)

The repo is a single web app under `webrtc/` with three deployable services:
a React SPA, an Actix-web Rust backend, and a separate Lightning paywall
server. The repo root contains only `webrtc/`, `.github/`, `README.md`, and
a vestigial `package-lock.json` that pulls in only `nostr-tools` and looks
orphaned.

### Frontend — [webrtc/package.json](webrtc/package.json)

- **Runtime:** Node 22, React 18, TypeScript 5.7, Vite 6
- **State:** `zustand@5`
- **UI:** `@mui/material@9` + `@mui/icons-material@9` + `@mui/x-data-grid@9`,
  `react-bootstrap@2.10` (legacy, still present), Emotion, `lucide-react`,
  `react-icons`, `@fortawesome/react-fontawesome`
- **Routing:** `react-router-dom@7`
- **Realtime / collab:** `simple-peer`, `peerjs`, `peer` (signaling),
  `yjs` + `y-websocket` + `y-quill`, `ws`
- **Editor:** `quill@2` + `quill-delta` + `quill-cursors` + `quill-to-word`
- **Calendar / date:** `react-big-calendar`, `moment`, `date-fns`
- **Networking:** `axios`, `jwt-decode`
- **Identity / docs:** `face-api.js`, `react-camera-pro`, `jspdf`, `ngeohash`
- **Nostr:** `nostr-tools@2.18`, `@nostr-dev-kit/ndk@2.14`, `@noble/secp256k1`
- **Test:** `jest@30`, `ts-jest`, `@testing-library/react`, `jest-dom`
- **Lint:** `eslint@9`, `typescript-eslint@8`
- **Misc:** `canvas-confetti`, `uuid`
- **Note:** `sweetalert2` was removed in commits `2b36b08` and `9c15937`
  and replaced by a custom MUI Snackbar/Dialog `AlertContext`. The README
  tech-stack table is stale on this point.

### Backend — [webrtc/src-rust/Cargo.toml](webrtc/src-rust/Cargo.toml)

Rust 2021, toolchain pinned via `rust-toolchain.toml`.

- **HTTP / WebSocket:** `actix-web@4` (with openssl), `actix-web-actors@4`,
  `actix-cors`, `actix-files`, `actix-multipart`
- **Async:** `tokio@1` (full), `tokio-util`, `tokio-stream`, `futures`,
  `futures-util`
- **DB:** `sqlx@0.7` (postgres, tokio-native-tls, macros, chrono,
  compile-time checked queries; cache committed at `webrtc/src-rust/.sqlx/`)
- **Auth / crypto:** `jsonwebtoken@9`, `bcrypt@0.15`, `secp256k1@0.28`,
  `sha2`, `hex`, `bech32`
- **Nostr:** `nostr@0.33`, `nostr-sdk@0.44`
- **AI / ML:** `ort@2.0.0-rc.12` (ONNX Runtime, load-dynamic),
  `tokenizers@0.21`, `ndarray@0.17`
- **Image:** `image@0.24`, `bardecoder@0.5`, `base64@0.21`
- **AWS / geo:** `aws-config@1`, `aws-sdk-s3@1`, `aws-sdk-location@1.97`,
  `geohash@0.13`, `maxminddb@0.27`
- **Logging:** `tracing`, `tracing-subscriber` (env-filter, fmt, json)
- **HTTP client:** `reqwest@0.11` (blocking, json, multipart)
- **Config:** `dotenv@0.15`, `openssl@0.10`
- **Note:** `warp@0.3` is in the manifest but the server is built on Actix
  — flagged below as possible dead dep.

### Paywall server — [webrtc/paywall-server/Cargo.toml](webrtc/paywall-server/Cargo.toml)

Separate Rust service. `actix-web@4`, `sqlx@0.7`, **`nostr-sdk@0.30`**
(different version from the main backend — flagged below),
`lightning-invoice@0.22`, `qrcode@0.12`, `bech32@0.9`, `tokio@1`,
`reqwest@0.12`, `urlencoding`, `regex`. Runs on port **8084**.

### Build & run scripts

From [webrtc/package.json](webrtc/package.json):

- `npm run dev` — `concurrently` runs `npm run frontend`
- `npm run frontend` — `vite` (dev server)
- `npm run build` — `tsc -b && vite build`
- `npm test` — `jest`
- `npm run lint` — `eslint .`
- `npm run preview` — `vite preview`
- `npm run yjs` — `npx y-websocket-server` (CRDT server, port 1234, TLS)

Backend: `cd webrtc/src-rust && cargo run` (port **6969**, HTTPS by default
via `USE_HTTPS` env var). Paywall: separate Rust binary, port **8084**.
Docker: `docker compose --env-file .env.test up` brings up Postgres 16,
backend, paywall, and Newman test runner.

### Config files present

- `webrtc/.env` (DATABASE_URL, JWT_SECRET, AWS, ONNX model dir)
- `webrtc/vite.config.ts`, `tsconfig.json` + `tsconfig.app.json` +
  `tsconfig.node.json`
- `webrtc/jest.config.cjs`, `webrtc/eslint.config.js`
- `webrtc/docker-compose.yaml`, `webrtc/Dockerfile.backend`
- `.github/workflows/ci.yaml`, `ci_proposed.yaml`
- `webrtc/src-rust/rust-toolchain.toml`

No Prettier config, no `.env.local`, no Tauri config anywhere.

---

## Project Structure

```text
MIL-Online/
├── README.md                 # Setup + security design (partially stale)
├── package-lock.json         # Vestigial; only nostr-tools — likely orphan
├── .github/workflows/        # CI pipelines (ci.yaml, ci_proposed.yaml)
└── webrtc/                   # The actual app — everything lives here
    ├── src/                  # React SPA (entry: main.tsx → App.tsx)
    │   ├── components/
    │   │   ├── Admin/        # Lawyer-side: Auth/, Approvals/, Calendar/, Sidebar
    │   │   ├── Client/       # Client-side: Auth/, Calendar/, Lawyers/, Home
    │   │   ├── Routes/       # Router + ProtectedRoute / GuestOnlyRoute
    │   │   ├── SessionPage.tsx  # Live session (video + Quill + Chat)
    │   │   ├── Video/        # WebRTC peer logic
    │   │   ├── Quill/        # Yjs-synced collaborative editor
    │   │   ├── Chat/         # Sidebar chat + AiChat tab
    │   │   ├── Screening/    # Indigency / certificate screening UI
    │   │   ├── Feed/         # Nostr feed
    │   │   ├── ProfileSettings/
    │   │   ├── States/       # Zustand stores (auth, nostr, quill, feed)
    │   │   ├── Utils/        # apiClient, NostrUtils*, FaceMatch, AlertContext
    │   │   └── Props/, css/
    │   ├── config/api.ts     # VITE_API_URL etc.
    │   ├── constants/, assets/
    │   ├── __tests__/        # Jest specs (auth-only coverage)
    │   ├── test/, setupTests.ts
    │   └── main.tsx, App.tsx, index.css
    ├── src-rust/             # Actix-web backend (port 6969)
    │   └── src/
    │       ├── main.rs       # Server, route registration, ONNX load
    │       └── components/
    │           ├── api/             # HTTP handlers (screening, affidavit, aws, ai_chat)
    │           ├── authentication/  # global_auth, client_auth, lawyer_auth
    │           ├── database/        # database_query, database_admin
    │           ├── services/        # screening_processor + screening_inference,
    │           │                    # affidavit_processor + affidavit_inference (workers)
    │           ├── structs/         # DTOs, ChallengeStore
    │           ├── enums/
    │           └── websockets/      # video_conference (Actix actor)
    ├── paywall-server/       # Separate Lightning-payment Rust service (port 8084)
    ├── public/               # face-api.js model shards, PDF templates
    ├── db/                   # dump.sql, affidavit_screening.sql
    ├── docs/                 # organized by component (auth/, nostr/, payments/, chat-attachments/, etc.)
    ├── postman/              # Newman API collections
    ├── docker-compose.yaml, Dockerfile.backend
    ├── vite.config.ts, jest.config.cjs, eslint.config.js
    ├── tsconfig*.json, package.json
    └── .env (gitignored)
```

---

## Feature Map (major features and their owning files)

| Feature | Owning files |
| --- | --- |
| **Lawyer signup wizard (5 steps)** | [signup.tsx](webrtc/src/components/Admin/Auth/signup/signup.tsx), [credsVerification.tsx](webrtc/src/components/Admin/Auth/signup/credsVerification.tsx), [affidavitGeneration.tsx](webrtc/src/components/Admin/Auth/signup/affidavitGeneration.tsx), [affidavitScreening.tsx](webrtc/src/components/Admin/Auth/signup/affidavitScreening.tsx), [faceVerification.tsx](webrtc/src/components/Admin/Auth/signup/faceVerification.tsx), [generateKey.tsx](webrtc/src/components/Admin/Auth/signup/generateKey.tsx) |
| **Lawyer login (Nostr nsec / NIP-07)** | [login.tsx](webrtc/src/components/Admin/Auth/login.tsx) ↔ [global_auth.rs](webrtc/src-rust/src/components/authentication/global_auth.rs), [lawyer_auth.rs](webrtc/src-rust/src/components/authentication/lawyer_auth.rs) |
| **Client signup / login** | [CSignup.tsx](webrtc/src/components/Client/Auth/CSignup.tsx), [CLogin.tsx](webrtc/src/components/Client/Auth/CLogin.tsx), [CGenerateKey.tsx](webrtc/src/components/Client/Auth/CGenerateKey.tsx) ↔ [client_auth.rs](webrtc/src-rust/src/components/authentication/client_auth.rs) |
| **Lawyer dashboard / approvals queue** | [AdminMain.tsx](webrtc/src/components/Admin/AdminMain.tsx), [ApprovalRequestsPage.tsx](webrtc/src/components/Admin/Approvals/ApprovalRequestsPage.tsx) |
| **Calendar / bookings (lawyer + client)** | [LawyerCalendar.tsx](webrtc/src/components/Admin/Calendar/LawyerCalendar.tsx), [calendar.tsx](webrtc/src/components/Client/Calendar/calendar.tsx) ↔ [database_query.rs](webrtc/src-rust/src/components/database/database_query.rs) (`lawyer_time_slots`) |
| **Affidavit-of-lawyer pipeline (AI screening)** | [affidavitGeneration.tsx](webrtc/src/components/Admin/Auth/signup/affidavitGeneration.tsx) + [affidavitScreening.tsx](webrtc/src/components/Admin/Auth/signup/affidavitScreening.tsx) ↔ [affidavit_screening.rs](webrtc/src-rust/src/components/api/affidavit_screening.rs) + [affidavit_processor.rs](webrtc/src-rust/src/components/services/affidavit_processor.rs) + [affidavit_inference.rs](webrtc/src-rust/src/components/services/affidavit_inference.rs) |
| **Certificate-of-indigency screening (AI)** | [CertificateScreeningPage.tsx](webrtc/src/components/Screening/CertificateScreeningPage.tsx), [affidavitApi.ts](webrtc/src/components/Screening/affidavitApi.ts) ↔ [screening.rs](webrtc/src-rust/src/components/api/screening.rs) + [screening_processor.rs](webrtc/src-rust/src/components/services/screening_processor.rs) + [screening_inference.rs](webrtc/src-rust/src/components/services/screening_inference.rs) |
| **Face verification (liveness + match)** | [faceVerification.tsx](webrtc/src/components/Admin/Auth/signup/faceVerification.tsx), [FaceMatch.ts](webrtc/src/components/Utils/FaceMatch.ts), [LivenessUtils.ts](webrtc/src/components/Utils/LivenessUtils.ts) — face-api.js, client-side only |
| **Lawyer directory** | [lawyers.tsx](webrtc/src/components/Client/Lawyers/lawyers.tsx) |
| **WebRTC video session** | [SessionPage.tsx](webrtc/src/components/SessionPage.tsx), [Video/](webrtc/src/components/Video/) ↔ [video_conference.rs](webrtc/src-rust/src/components/websockets/video_conference.rs) |
| **Collaborative document editor** | [Quill/](webrtc/src/components/Quill/) — Yjs + y-websocket on port 1234 |
| **Sidebar chat** | [Chat.tsx](webrtc/src/components/Chat/Chat.tsx) |
| **AI chat** | [AiChat.tsx](webrtc/src/components/Chat/AiChat.tsx) ↔ [ai_chat.rs](webrtc/src-rust/src/components/api/ai_chat.rs) — `gemma3:12b` via Ollama at hardcoded `192.168.1.74:11434` |
| **Nostr feed** | [feed.tsx](webrtc/src/components/Feed/feed.tsx) — uses NDK + SimplePool |
| **Nostr key gen + relay publish** | [generateKey.tsx](webrtc/src/components/Admin/Auth/signup/generateKey.tsx), [NostrUtilsMan.ts](webrtc/src/components/Utils/NostrUtilsMan.ts), [NostrUtilsGlobal.ts](webrtc/src/components/Utils/NostrUtilsGlobal.ts), [NostrUtilsExt.ts](webrtc/src/components/Utils/NostrUtilsExt.ts) |
| **Profile settings** | [Profile.tsx](webrtc/src/components/ProfileSettings/Profile.tsx) |
| **Custom MUI alert / confirm** | [AlertContext.tsx](webrtc/src/components/Utils/AlertContext.tsx) |
| **S3 presigned upload / download** | [aws.rs](webrtc/src-rust/src/components/api/aws.rs) — `/api/upload`, `/api/affidavit_upload`, `/api/pro_bono_upload`, `/api/get_document`, `/api/geocode` |
| **JWT + refresh-token rotation** | [global_auth.rs](webrtc/src-rust/src/components/authentication/global_auth.rs) (challenge store, JWT issue), [database_query.rs](webrtc/src-rust/src/components/database/database_query.rs) (`refresh_tokens` table) |
| **Lightning / on-chain paywall** | [paywall-server/](webrtc/paywall-server/) — separate service; `invoices`, `btcpay_onchain_payments` tables |

### Database tables (Postgres 16)

Schema in [webrtc/db/dump.sql](webrtc/db/dump.sql) and
[webrtc/db/affidavit_screening.sql](webrtc/db/affidavit_screening.sql):

`users`, `refresh_tokens`, `lawyer_time_slots`, `screening_submissions`,
`affidavit_screening_submissions`, `approval`, `rooms`, `tickets`,
`invoices`, `btcpay_onchain_payments`, `pro_bono_codes`,
`pro_bono_monthly_usage`.

### AI / inference (RULE 8 — confirm Gemma-only)

Two Gemma deployments coexist:

- **Gemma-4-e2b-it via ONNX, in-process.** Three sessions
  (`vision_encoder_q4`, `embed_tokens_q4`, `decoder_model_merged_q4`)
  loaded once at server boot from the `models/gemma4-e2b-onnx-q4/`
  directory ([main.rs:96](webrtc/src-rust/src/main.rs#L96)). Used for
  certificate-of-indigency screening and affidavit-of-lawyer screening
  (OCR + 9-point compliance check + embossed seal detection).
- **Gemma3:12b via Ollama HTTP.** Hardcoded at
  `http://192.168.1.74:11434/api/generate`
  ([ai_chat.rs:45-47](webrtc/src-rust/src/components/api/ai_chat.rs#L45-L47)).
  Used for the AI chat feature only. Same physical host as Postgres.

No other AI providers (no OpenAI, Anthropic, Cohere, Google Cloud AI, HF
inference). Both runtimes are Gemma — RULE 8 holds — but the runtime split
is non-obvious. See open question 1 below.

---

## Data Flow (2 features traced end to end)

### Flow 1 — Affidavit-of-lawyer screening (the most complex feature)

This gates lawyer signup. Step 2 generates the affidavit PDF (jsPDF), the
user prints/signs/notarizes/apostilles it, scans it back, and uploads it
together with their ID card. Step 3 polls until the AI verdict is in.

1. **Frontend, Step 2 — form + offline notarization.**
   [affidavitGeneration.tsx](webrtc/src/components/Admin/Auth/signup/affidavitGeneration.tsx).
   Form data is captured into `useAffidavitState` (Zustand). jsPDF builds a
   4-clause PDF, the user prints / signs / notarizes / apostilles offline,
   then uploads scanned affidavit + ID card.
2. **Two presigned uploads.** Frontend calls `POST /api/affidavit_upload`
   ([aws.rs](webrtc/src-rust/src/components/api/aws.rs)) twice → backend
   returns `{upload_url, file_url}` per asset → frontend `PUT`s bytes
   directly to S3.
3. **Submission create.** Frontend `POST /affidavit_screening/submissions`
   ([affidavit_screening.rs:14-87](webrtc/src-rust/src/components/api/affidavit_screening.rs#L14-L87))
   with `affidavit_key`, `id_card_key`, full name, country, address,
   registry website, optional `npub`. If `npub` matches a `users` row, the
   submission is associated with that lawyer; otherwise `lawyer_id` is
   `NULL` (signup-time path). INSERT into `affidavit_screening_submissions`
   with `processing_state='queued'`,
   `ml_model_version='gemma-4-e2b-it'`. Returns the row.
4. **Background worker.**
   [affidavit_processor.rs::start_affidavit_worker](webrtc/src-rust/src/components/services/affidavit_processor.rs)
   polls every 2s (env `AFFIDAVIT_WORKER_POLL_MS`) with
   `SELECT ... FOR UPDATE SKIP LOCKED LIMIT 1` to claim a queued row,
   marks `running`, pre-fills `compliance_fields` JSONB with all 9 keys
   set to `null` (drives the "Checking…" spinner UI).
5. **Inference.**
   [affidavit_inference.rs::run_affidavit_screening](webrtc/src-rust/src/components/services/affidavit_inference.rs).
   Presign S3 → download bytes → run Gemma-4 ONNX on the original image
   with the `AFFIDAVIT_OCR_INSTRUCTION` prompt. Extract the 9 compliance
   fields: `opening_declaration`, `clause_1_identity`, `clause_2_standing`,
   `clause_3_purpose`, `clause_4_oath`, `closing`, `signature_block`,
   `notary_jurat`, `notary_registry`. Heuristic fallback: if output looks
   unreadable, apply Otsu binarization and rerun, keep best.
6. **Seal detection.**
   [screening_inference.rs:569-680::detect_notary_seal_in_embossed](webrtc/src-rust/src/components/services/screening_inference.rs#L569-L680).
   Pure CV — no ML — emboss kernel + circular Hough-like detector across
   lower-left ROI; returns `{status, confidence, reason}`. Stored under
   `compliance_fields._seal_detection`.
7. **Verdict + write-back.** All 9 fields true →
   `classification_label='affidavit_compliant'`. Any false / null /
   template marker → `affidavit_non_compliant`. UPDATE row with
   `processing_state='completed'`, label, confidence, JSONB.
8. **Frontend, Step 3 — polling + face crop.**
   [affidavitScreening.tsx](webrtc/src/components/Admin/Auth/signup/affidavitScreening.tsx)
   polls `GET /affidavit_screening/submissions` every 3s, renders the
   9-item checklist + embossed-seal card. On compliant, runs face-api.js
   client-side to crop the face from the ID card image, stores it as the
   profile pic, advances to Step 4.

### Flow 2 — Lawyer signup completion (Step 5: key generation + persist)

1. **Key generation.**
   [generateKey.tsx:24-85](webrtc/src/components/Admin/Auth/signup/generateKey.tsx#L24-L85).
   `nostr-tools.generateSecretKey()` creates the keypair; `nip19` encodes
   `nsec` / `npub`.
2. **Profile pic upload.** `POST /api/upload`
   ([aws.rs](webrtc/src-rust/src/components/api/aws.rs)) → backend returns
   presigned PUT URL + final file URL. Frontend PUTs the cropped face
   bytes to S3.
3. **Badge build.** `POST /api/badge` returns a kind-10777 Nostr badge
   event template (pubkey + created_at) for the lawyer.
4. **User persist.** `POST /api/signup`
   ([lawyer_auth.rs](webrtc/src-rust/src/components/authentication/lawyer_auth.rs))
   with `{ npub, is_lawyer: true }` → backend INSERTs into `users`. No
   password — Nostr challenge-response replaces it (see
   [README.md §Authentication](README.md#authentication)).
5. **Relay publish.** Frontend uses
   [NostrUtilsMan.ts::publishMetadata](webrtc/src/components/Utils/NostrUtilsMan.ts#L38-L94)
   (kind 0) and `publishBadge` (kind 10777), signing client-side with
   `nostr-tools.finalizeEvent`, broadcasting via `SimplePool` to a
   hardcoded relay set: damus.io, snort.social, primal.net, nos.lol,
   nostr.wine.
6. **Local persist.** `nsec`, `npub`, `seckey` written to `localStorage`
   under `accountInfo` for future signing; `useTokenState` (Zustand)
   holds in-memory access token + auth context.
7. **Redirect** to `/login`.

---

## Risks and Unknowns

These are flagged, not fixed.

### AI / inference

- **Two Gemma deployments coexist** (Gemma-4 ONNX in-process +
  Gemma3:12b via Ollama). Both are Gemma — RULE 8 holds — but the runtime
  split is non-obvious and the Ollama IP is the same physical host as
  Postgres (per [README.md:349](README.md#L349)).
- The Ollama endpoint
  ([ai_chat.rs:45](webrtc/src-rust/src/components/api/ai_chat.rs#L45)) is
  **not env-configurable**; breaks if the LAN host moves.
- AI chat has **no conversation history persistence** — fresh context per
  request, acknowledged in
  [ai_chat.rs:11-13](webrtc/src-rust/src/components/api/ai_chat.rs#L11-L13).
- ONNX session access uses `Mutex::lock().unwrap()` at multiple sites in
  [screening_inference.rs](webrtc/src-rust/src/components/services/screening_inference.rs)
  (~lines 757, 784, 872) — panic on poison.

### Robustness

- [main.rs:213-220](webrtc/src-rust/src/main.rs#L213-L220) — SSL cert load
  uses `.unwrap()`; missing certs panic the server.
- S3 presign in
  [screening_processor.rs](webrtc/src-rust/src/components/services/screening_processor.rs)
  (~line 112) is **not retried** — transient S3 errors fail the submission
  silently.
- **No rate limiting** on `/screening/submissions` or
  `/affidavit_screening/submissions` — abuse vector for compute-heavy ML
  inference.
- `POST /affidavit_screening/submissions` accepts an unauthenticated
  request when no `npub` is supplied (signup-time path). Confirm intent.
- Affidavit non-compliance uses heuristic fallback to Otsu enhancement —
  could mask genuinely non-compliant documents whose OCR happens to look
  "low quality."

### Documentation drift

- [README.md:77](README.md#L77) still lists SweetAlert2; commits `2b36b08`
  + `9c15937` replaced it with MUI alerts.
- README tech-stack table doesn't list MUI, Gemma, ONNX, ai_chat / Ollama,
  paywall-server, or the Postman/Newman test harness in the Backend
  section.
- README "Version History" is `#TODO`.
- README's File Tree omits `paywall-server/`, `services/`, `db/`,
  `postman/`.

### Repository hygiene

- Vestigial root [package-lock.json](package-lock.json) at the repo root
  contains only `nostr-tools` — looks orphaned and unused. The real
  lockfile is [webrtc/package-lock.json](webrtc/package-lock.json).
- `nostr-sdk` version skew between services: main backend pins `0.44.1`,
  paywall server pins `0.30.0`. Confirm intentional.
- `warp@0.3` is in
  [webrtc/src-rust/Cargo.toml](webrtc/src-rust/Cargo.toml) but the server
  is built on Actix — verify whether it's actually used or dead dep.
- Branch `ralph-dev` has uncommitted changes to `affidavitScreening.tsx`,
  `HomeRoomsState.test.tsx`, `package.json`, `package-lock.json`. This
  brief describes the on-disk state including those.

### Testing

- Jest covers auth flows + route guards only (`webrtc/src/__tests__/`).
  Not covered: signup wizard steps, affidavit pipeline, screening UI,
  calendar, chat, video, Yjs editor, Nostr publishing, face liveness
  (mocked away in tests).
- ONNX inference and seal detection have no Rust unit tests visible.
- Newman / Postman covers HTTP-level API behavior (collection at
  [webrtc/postman/](webrtc/postman/)).

---

## Questions for Ralph before we start

1. **Two Gemma runtimes.** Gemma-4 ONNX in-process for screening vs.
   Gemma3:12b via Ollama HTTP for chat. Is the dual setup intentional and
   stable, or is one being phased out? Which one is canonical for any new
   AI feature?
2. **Hardcoded `192.168.1.74` for Ollama.** Same host as Postgres. Treat
   as production infrastructure, or a dev-only stub that needs envification
   (flag only — not asking to fix)?
3. **Uncommitted changes on `ralph-dev`.** Treat as the authoritative
   baseline, or unrelated WIP I should ignore?
4. **README maintenance.** README is partially stale (SweetAlert2; no
   MUI / Gemma / paywall in tech-stack table; Version History TODO).
   Should this brief become the source of truth and README stay
   marketing-ish, or is a README refresh planned?
5. **Document drafting export.** "Drafter" is in the project name, but the
   only doc-generation I found is frontend `jspdf` in Step 2 and
   `quill-to-word` for the collaborative editor. Is that the entire
   drafting pipeline, or is server-side docx/PDF generation planned?
