# Current Schema & `users` Refactoring Proposal

Source: `webrtc/db/dump.sql` (33 tables, as of 2026-09-03). This doc is a design reference for
refactoring `users` — not yet implemented. See `CLAUDE.md`'s note on `db/migrations/` coordination
before turning any part of this into a real migration.

Each table below is grouped by domain, with a one-line purpose note, its columns as a table, and
its keys/constraints as a bullet list underneath.

## 1. Existing tables

### Core identity

**`users`** — every account (client, lawyer, paralegal, super_admin). See
[Section 2](#2-why-users-needs-refactoring) for why this one needs work.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | integer | NOT NULL | |
| npub | text | NOT NULL | |
| is_lawyer | boolean | NOT NULL | false |
| lightning_contact | text | | |
| consultation_fee_sats | integer | | 1000 |
| onchain_address | text | | |
| geohash | character varying | | |
| is_super_admin | boolean | NOT NULL | false |
| approval_status | character varying(20) | NOT NULL | 'approved' |
| rejection_feedback | text | | |
| reviewed_at | timestamptz | | |
| profile_pic_url | text | | |
| live_check_photo | text | | |
| is_paralegal | boolean | NOT NULL | false |
| btcpay_url | text | | |
| btcpay_store_id | text | | |
| btcpay_api_key_enc | bytea | | |
| created_at | timestamptz | NOT NULL | now() |
| last_login_at | timestamptz | | |
| nwc_connection_enc | bytea | | |
| bolt12_offer | text | | |
| previously_approved | boolean | NOT NULL | false |
| deactivated_at | timestamptz | | |
| deactivated_by_user_id | integer | | |
| probono_annual_limit | integer | NOT NULL | 60 |

- PRIMARY KEY (id); UNIQUE (npub)
- CHECK: approval_status IN ('pending','approved','rejected')
- CHECK: probono_annual_limit > 0
- FOREIGN KEY (deactivated_by_user_id) → users(id) ON DELETE SET NULL
- UNIQUE INDEX `uq_users_lawyer_approved` ON (npub) WHERE is_lawyer = true AND approval_status = 'approved'

**`admin_persona_profiles`** — paralegal-specific profile (name, department), already split out of
`users`.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| user_id | integer | NOT NULL | |
| role | character varying(20) | NOT NULL | |
| full_name | text | NOT NULL | |
| department | text | | |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |

- PRIMARY KEY (id)
- CHECK: role IN ('paralegal')
- FOREIGN KEY (user_id) → users(id) ON DELETE CASCADE

**`user_invites`** — invite-link based Paralegal account creation.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| token_hash | text | NOT NULL | |
| invited_role | character varying(20) | NOT NULL | |
| full_name | text | NOT NULL | |
| department | text | | |
| created_by_user_id | integer | | |
| status | character varying(20) | NOT NULL | 'pending' |
| expires_at | timestamptz | NOT NULL | |
| used_at | timestamptz | | |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |

- PRIMARY KEY (id)
- CHECK: invited_role IN ('paralegal')
- CHECK: status IN ('pending','used','expired','revoked')
- FOREIGN KEY (created_by_user_id) → users(id) ON DELETE SET NULL

**`refresh_tokens`** — JWT refresh token store.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| user_id | bigint | NOT NULL | |
| token_hash | text | NOT NULL | |
| expires_at | timestamptz | NOT NULL | |
| created_at | timestamptz | NOT NULL | now() |

- PRIMARY KEY (id)
- FOREIGN KEY (user_id) → users(id) ON DELETE CASCADE

### Lawyer-specific

**`lawyer_practice_areas`** — one row per practice-area tag a lawyer has.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| lawyer_id | integer | NOT NULL | |
| practice_area | character varying(64) | NOT NULL | |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |

- PRIMARY KEY (id)
- FOREIGN KEY (lawyer_id) → users(id) ON DELETE CASCADE

**`lawyer_time_slots`** — booking slots (available/booked/pending/cancelled).

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| lawyer_id | bigint | NOT NULL | |
| client_id | bigint | | |
| start_time | timestamptz | NOT NULL | |
| end_time | timestamptz | NOT NULL | |
| status | character varying(20) | NOT NULL | |
| reason | text | | |
| created_at | timestamptz | | CURRENT_TIMESTAMP |
| updated_at | timestamptz | | CURRENT_TIMESTAMP |
| payment_session_id | integer | | |
| attorney_confirmed | boolean | NOT NULL | false |
| reserved_until | timestamptz | | |
| payment_tier | character varying(32) | | |
| lightning_payment_hash | text | | |
| payment_proof_key | text | | |
| invoice_id | integer | | |

- PRIMARY KEY (id)
- CHECK: status IN ('booked','unavailable','cancelled','pending')
- CHECK: end_time > start_time

**`approval`** — legacy lawyer document approval (superseded by `approval_status` on `users` +
affidavit screening).

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| lawyer_id | integer | NOT NULL | |
| document1 | text | | |
| document2 | text | | |
| status | character varying(255) | NOT NULL | |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| updated_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |

- PRIMARY KEY (id)
- FOREIGN KEY (lawyer_id) → users(id) ON DELETE CASCADE

**`affidavit_screening_submissions`** — ML-screened affidavit-of-lawyer submissions.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| lawyer_id | integer | | |
| affidavit_key | text | NOT NULL | |
| id_card_key | text | NOT NULL | |
| full_name | text | NOT NULL | |
| country | text | NOT NULL | |
| address | text | NOT NULL | |
| lawyer_registry_website | text | | |
| status | character varying(20) | NOT NULL | 'pending' |
| reviewer_notes | text | | |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| updated_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| classification_label | character varying(100) | | |
| classification_confidence | double precision | | |
| compliance_fields | jsonb | | |
| ml_model_version | character varying(100) | | |
| processing_state | character varying(20) | NOT NULL | 'queued' |
| processing_error | text | | |
| selfie_key | text | | |
| generic_verification_state | character varying(20) | NOT NULL | 'not_applicable' |
| generic_verification_matched | boolean | | |
| generic_verification_confidence | double precision | | |
| generic_verification_source_url | text | | |
| generic_verification_checked_at | timestamptz | | |
| requeue_count | integer | NOT NULL | 0 |
| face_match_distance | double precision | | |
| verified_registry_url | text | | |

- PRIMARY KEY (id)
- CHECK: processing_state IN ('queued','running','completed','failed')
- CHECK: status IN ('pending','approved','rejected')
- FOREIGN KEY (lawyer_id) → users(id) ON DELETE CASCADE

**`lawyer_cleanup_worker_config`** / **`lawyer_cleanup_breaker_episode`** — singleton
config/circuit-breaker rows for a background lawyer-cleanup worker.

| Table | Column | Type | Nullable | Default |
|---|---|---|---|---|
| lawyer_cleanup_worker_config | id | smallint | NOT NULL | |
| | enabled | boolean | NOT NULL | false |
| | updated_by_user_id | integer | | |
| | updated_at | timestamptz | NOT NULL | now() |
| lawyer_cleanup_breaker_episode | id | smallint | NOT NULL | |
| | pool_size_at_start | bigint | NOT NULL | |
| | cumulative_deleted | bigint | NOT NULL | |
| | updated_at | timestamptz | NOT NULL | now() |

- Both: CHECK (id = 1) — singleton row
- lawyer_cleanup_worker_config: FOREIGN KEY (updated_by_user_id) → users(id)

### Payments

**`invoices`** — Lightning invoice-based bookings (lawyer/platform fee split).

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | integer | NOT NULL | |
| lawyer_id | integer | NOT NULL | |
| lawyer_wallet | text | NOT NULL | |
| platform_wallet | text | NOT NULL | |
| user_invoice | text | NOT NULL | |
| user_payment_hash | text | NOT NULL | |
| consultation_fee_sats | integer | NOT NULL | |
| platform_fee_sats | integer | NOT NULL | |
| amount_forwarded_to_lawyer_sats | integer | NOT NULL | |
| total_amount_sats | integer | NOT NULL | |
| paid | boolean | | false |
| forwarded_to_lawyer | boolean | | false |
| lawyer_invoice | text | | |
| lawyer_payment_hash | text | | |
| created_at | timestamptz | | CURRENT_TIMESTAMP |
| paid_at | timestamptz | | |
| forwarded_at | timestamptz | | |
| verification_attempts | integer | | 0 |
| forward_error | text | | |
| forward_attempts | integer | | 0 |
| last_forward_attempt | timestamptz | | |
| verify_url | text | | |
| direct_verification_method | text | | |
| nip57_zapper_pubkey | text | | |
| client_id | bigint | | |
| payment_tier | text | | |

- PRIMARY KEY (id)

**`split_payment_sessions`** — split Lightning payment session (attorney + platform legs).

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | integer | NOT NULL | |
| lawyer_id | integer | NOT NULL | |
| attorney_invoice | text | NOT NULL | |
| attorney_payment_hash | text | | |
| attorney_wallet | text | NOT NULL | |
| attorney_fee_sats | integer | NOT NULL | |
| attorney_verify_url | text | | |
| platform_invoice | text | NOT NULL | |
| platform_payment_hash | text | NOT NULL | |
| platform_fee_sats | integer | NOT NULL | |
| attorney_paid | boolean | | false |
| platform_paid | boolean | | false |
| platform_paid_at | timestamp (no tz) | | |
| meeting_link_released | boolean | | false |
| created_at | timestamp (no tz) | | CURRENT_TIMESTAMP |
| expires_at | timestamp (no tz) | NOT NULL | |
| attorney_confirmed | boolean | | false |
| attorney_declined | boolean | | false |
| attorney_ack | boolean | | false |
| cancelled | boolean | | false |
| refund_url | text | | |

- PRIMARY KEY (id)

**`btcpay_onchain_payments`** — BTCPay on-chain payment tracking.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | integer | NOT NULL | |
| lawyer_id | integer | NOT NULL | |
| btcpay_invoice_id | text | NOT NULL | |
| address | text | NOT NULL | |
| txid | text | | |
| amount_received_sats | bigint | | |
| platform_fee_sats | bigint | | |
| lawyer_amount_sats | bigint | | |
| paid | boolean | | false |
| forwarded | boolean | | false |
| forward_txid | text | | |
| forward_error | text | | |
| forward_attempts | integer | | 0 |
| last_forward_attempt | timestamptz | | |
| created_at | timestamptz | | CURRENT_TIMESTAMP |
| paid_at | timestamptz | | |
| forwarded_at | timestamptz | | |
| expires_at | timestamptz | NOT NULL | |
| client_id | bigint | | |

- PRIMARY KEY (id)

**`pro_bono_codes`** / **`pro_bono_monthly_usage`** — pro-bono code issuance and usage-cap
tracking.

| Table | Column | Type | Nullable | Default |
|---|---|---|---|---|
| pro_bono_codes | id | integer | NOT NULL | |
| | code | text | NOT NULL | |
| | lawyer_id | integer | NOT NULL | |
| | description | text | | |
| | valid_month | integer | NOT NULL | |
| | valid_year | integer | NOT NULL | |
| | is_used | boolean | | false |
| | used_by_user_id | integer | | |
| | created_at | timestamptz | | CURRENT_TIMESTAMP |
| | used_at | timestamptz | | |
| | reserved_client_id | integer | | |
| | screening_submission_id | bigint | | |
| | reserved_at | timestamptz | | |
| pro_bono_monthly_usage | id | integer | NOT NULL | |
| | user_id | integer | NOT NULL | |
| | lawyer_id | integer | NOT NULL | |
| | booking_month | integer | NOT NULL | |
| | booking_year | integer | NOT NULL | |
| | code_id | integer | NOT NULL | |
| | booking_id | integer | | |
| | created_at | timestamptz | | CURRENT_TIMESTAMP |

- pro_bono_codes: PRIMARY KEY (id); CHECK valid_month 1–12; CHECK valid_year >= 2024
- pro_bono_codes: FOREIGN KEY (lawyer_id) → users(id) ON DELETE CASCADE
- pro_bono_codes: FOREIGN KEY (used_by_user_id) → users(id) ON DELETE SET NULL
- pro_bono_codes: FOREIGN KEY (reserved_client_id) → users(id) ON DELETE SET NULL
- pro_bono_monthly_usage: PRIMARY KEY (id); FOREIGN KEY (lawyer_id) → users(id) ON DELETE CASCADE

### Chat & collaboration

**`conversations`** — 1:1 MLS chat conversation pairing.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| user_a_id | integer | NOT NULL | |
| user_b_id | integer | NOT NULL | |
| created_at | timestamptz | NOT NULL | now() |
| last_message_at | timestamptz | | |

- PRIMARY KEY (id)
- CHECK: user_a_id < user_b_id
- FOREIGN KEY (user_a_id) → users(id) ON DELETE CASCADE
- FOREIGN KEY (user_b_id) → users(id) ON DELETE CASCADE

**`chat_messages`** — encrypted-at-rest in-room session chat (AES-256-GCM; **not** the MLS chat,
which never touches the DB in plaintext or ciphertext content).

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| conversation_id | bigint | NOT NULL | |
| sender_user_id | integer | NOT NULL | |
| recipient_user_id | integer | NOT NULL | |
| content_ciphertext | bytea | NOT NULL | |
| content_nonce | bytea | NOT NULL | |
| enc_version | smallint | NOT NULL | 1 |
| created_at | timestamptz | NOT NULL | now() |
| delivered_at | timestamptz | | |
| read_at | timestamptz | | |

- PRIMARY KEY (id)
- FOREIGN KEY (sender_user_id) → users(id) ON DELETE CASCADE
- FOREIGN KEY (recipient_user_id) → users(id) ON DELETE CASCADE

**`blobs`** — chat attachment metadata (Blossom protocol), lifecycle-tracked.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| sha256 | text | NOT NULL | |
| size_bytes | bigint | NOT NULL | |
| mime_type | text | NOT NULL | |
| uploader_user_id | integer | NOT NULL | |
| conversation_id | bigint | | |
| uploaded_at | timestamptz | NOT NULL | now() |
| withdrawn_at | timestamptz | | |
| last_accessed_at | timestamptz | NOT NULL | now() |

- PRIMARY KEY (id)
- FOREIGN KEY (uploader_user_id) → users(id) ON DELETE CASCADE

**`rooms`** — video/document session rooms.

| Column | Type | Nullable | Default |
|---|---|---|---|
| room_id | integer | NOT NULL | |
| room_name | character varying(255) | NOT NULL | |
| user_count | integer | NOT NULL | |
| active | boolean | NOT NULL | false |

- FOREIGN KEY (room_id) → users(id) ON DELETE CASCADE

### Screening

**`screening_submissions`** — certificate-of-indigency ML screening.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| client_id | integer | NOT NULL | |
| lawyer_id | integer | NOT NULL | |
| certificate_key | text | NOT NULL | |
| status | character varying(20) | NOT NULL | 'pending' |
| reviewer_notes | text | | |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| updated_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| classification_label | character varying(100) | | |
| classification_confidence | double precision | | |
| ml_model_version | character varying(100) | | |
| processing_state | character varying(20) | NOT NULL | 'queued' |
| processing_error | text | | |
| requeue_count | integer | NOT NULL | 0 |

- PRIMARY KEY (id)
- CHECK: processing_state IN ('queued','running','completed','failed')
- CHECK: status IN ('pending','approved','rejected')
- FOREIGN KEY (client_id) → users(id) ON DELETE CASCADE
- FOREIGN KEY (lawyer_id) → users(id) ON DELETE CASCADE

(`affidavit_screening_submissions` is listed above, under Lawyer-specific.)

### Admin / platform

**`persona_tab_permissions`** — runtime matrix: which dashboard tabs each role can use, a real
backend authorization source.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| role | character varying(20) | NOT NULL | |
| tab_key | character varying(40) | NOT NULL | |
| enabled | boolean | NOT NULL | true |
| updated_by_user_id | integer | | |
| updated_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |

- PRIMARY KEY (id)
- CHECK: role IN ('super_admin','paralegal')
- CHECK: role <> 'super_admin' OR enabled (anti-lockout)
- FOREIGN KEY (updated_by_user_id) → users(id) ON DELETE SET NULL

**`audit_logs`** — structured security/compliance event log.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| occurred_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| category | character varying(20) | NOT NULL | |
| event_type | text | NOT NULL | |
| severity | character varying(10) | NOT NULL | 'info' |
| actor_user_id | integer | | |
| actor_npub | text | | |
| actor_role | character varying(20) | | |
| message | text | NOT NULL | |
| details | jsonb | | |

- PRIMARY KEY (id)
- CHECK: category IN ('auth','account_admin','ticket','sla','badge','attachment','other')
- CHECK: severity IN ('debug','info','warning','error','critical')
- FOREIGN KEY (actor_user_id) → users(id) ON DELETE SET NULL

**`account_badges`** — server-authoritative badge record (all vouched-for roles) + JPEG.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| npub | text | NOT NULL | |
| badge_type | text | NOT NULL | |
| issued_at | timestamptz | NOT NULL | now() |
| badge_image | text | NOT NULL | |
| submission_id | bigint | | |
| badge_version | smallint | NOT NULL | 1 |
| nostr_event_id | character varying(64) | | |
| revoked_at | timestamptz | | |

- PRIMARY KEY (id)
- CHECK: badge_type IN ('lawyer','paralegal','super_admin')
- FOREIGN KEY (npub) → users(npub) ON DELETE CASCADE
- UNIQUE INDEX `uq_account_badges_active` ON (npub) WHERE revoked_at IS NULL

**`lawyer_badges`** — **legacy**, superseded by `account_badges`; candidate for drop.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | integer | NOT NULL | |
| npub | text | NOT NULL | |
| issued_at | timestamptz | NOT NULL | now() |
| badge_image | text | NOT NULL | |
| submission_id | bigint | | |
| badge_version | smallint | NOT NULL | 1 |
| nostr_event_id | character varying(64) | | |

- PRIMARY KEY (id); UNIQUE (npub)
- FOREIGN KEY (npub) → users(npub) ON DELETE CASCADE

**`notifications`** — in-app notifications.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| recipient_user_id | integer | NOT NULL | |
| notif_type | character varying(30) | NOT NULL | |
| title | text | NOT NULL | |
| body | text | | |
| reference_id | bigint | | |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| read_at | timestamptz | | |

- PRIMARY KEY (id)
- FOREIGN KEY (recipient_user_id) → users(id) ON DELETE CASCADE

**`calendar_events`** — unavailability blocks, notes, tasks (FullCalendar-backed).

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| owner_user_id | bigint | NOT NULL | |
| start_time | timestamptz | NOT NULL | |
| end_time | timestamptz | NOT NULL | |
| status | character varying(20) | NOT NULL | 'active' |
| reason | text | | |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| updated_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| event_type | character varying(20) | NOT NULL | 'unavailable' |
| title | text | | |
| description | text | | |
| assignee_user_id | bigint | | |
| created_by_user_id | bigint | NOT NULL | |
| task_status | character varying(20) | | |

- PRIMARY KEY (id)
- CHECK: event_type IN ('unavailable','note','task')
- CHECK: status IN ('active','cancelled')
- CHECK: end_time > start_time
- CHECK: task_status IS NULL OR task_status IN ('pending','in_progress','done')
- CHECK: task_status/assignee_user_id required exactly when event_type = 'task'
- FOREIGN KEY (assignee_user_id) → users(id) ON DELETE SET NULL
- FOREIGN KEY (created_by_user_id) → users(id) ON DELETE SET NULL
- FOREIGN KEY (owner_user_id) → users(id) ON DELETE CASCADE

**`support_tickets`** — universal ticket filing → GitHub issue outbox.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| title | text | NOT NULL | |
| body | text | NOT NULL | |
| reporter_user_id | integer | | |
| reporter_role | character varying(20) | NOT NULL | |
| is_urgent | boolean | NOT NULL | false |
| screenshot_key | text | | |
| log_text | text | | |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| updated_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| severity | character varying(10) | NOT NULL | 'normal' |
| diagnostic_context | jsonb | | |
| attached_logs | jsonb | | |
| github_issue_url | text | | |
| github_issue_number | integer | | |
| github_delivery_status | character varying(20) | NOT NULL | 'pending' |
| github_delivery_attempts | integer | NOT NULL | 0 |
| github_last_attempt_at | timestamptz | | |
| github_next_attempt_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| github_last_error | text | | |
| target_repo | character varying(20) | NOT NULL | 'maintainer' |

- PRIMARY KEY (id)
- CHECK: attached_logs NULL, or object with mode IN ('latest_error','last_20')
- CHECK: reporter_role IN ('client','lawyer','paralegal','super_admin')
- CHECK: severity IN ('critical','grave','serious','normal','minor','wishlist')
- CHECK: target_repo IN ('maintainer','host')
- FOREIGN KEY (reporter_user_id) → users(id) ON DELETE SET NULL

**`host_github_config`** — singleton: GitHub token/repo config for the outbox worker.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | smallint | NOT NULL | 1 |
| repo_url | text | | |
| api_token_enc | bytea | | |
| updated_by_user_id | integer | | |
| updated_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |

- CHECK (id = 1) — singleton row
- FOREIGN KEY (updated_by_user_id) → users(id) ON DELETE SET NULL

**`tickets`** — **legacy**, pre-`support_tickets` ticket table; candidate for drop.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | integer | NOT NULL | |
| ticket_number | integer | | |
| name | text | | |
| description | text | | |
| docs | text | | |
| image | text | | |
| lawyer_id | integer | | |
| created_at | timestamptz | | now() |

- PRIMARY KEY (id)

**`_sqlx_migrations`** — sqlx's own migration-tracking table (not part of the domain model).

| Column | Type | Nullable | Default |
|---|---|---|---|
| version | bigint | NOT NULL | |
| description | text | NOT NULL | |
| installed_on | timestamptz | NOT NULL | now() |
| success | boolean | NOT NULL | |
| checksum | bytea | NOT NULL | |
| execution_time | bigint | NOT NULL | |

## 2. Why `users` needs refactoring

Current `users` (24 columns, see full table above):

**Problem 1 — three booleans standing in for one role.** `is_lawyer`, `is_super_admin`,
`is_paralegal` model a single-choice attribute (a user's role) as three independent flags, with
nothing in the schema preventing more than one being true at once.

**Problem 2 — lawyer-only columns live on every row.** These 14 columns are only ever populated
when `is_lawyer = true`; every client/paralegal/super_admin row carries them as `NULL`:

```
lightning_contact, consultation_fee_sats, onchain_address, btcpay_url,
btcpay_store_id, btcpay_api_key_enc, nwc_connection_enc, bolt12_offer,
approval_status, rejection_feedback, reviewed_at, live_check_photo,
previously_approved, probono_annual_limit
```

This is a transitive dependency through subtype — the value depends on *what kind of row this
is*, not on the user's own identity — which is what 3NF-style normalization and table-per-subtype
design both flag as a smell. It's also inconsistent with how the codebase already treats the
*other* two personas: `admin_persona_profiles` already splits paralegal-only fields out of
`users`. Lawyer never got the same treatment — most likely because these columns were added
incrementally (Lightning fields, then BTCPay fields, then screening/approval fields) rather than
designed up front.

## 3. Proposed split

**`users`** (identity + fields common to every role)

| Column | Notes |
|---|---|
| id | PK |
| npub | UNIQUE |
| role | replaces is_lawyer/is_super_admin/is_paralegal — 'client' \| 'lawyer' \| 'paralegal' \| 'super_admin' |
| geohash | |
| profile_pic_url | |
| created_at | |
| last_login_at | |
| deactivated_at | |
| deactivated_by_user_id | FK → users.id |

**`lawyer_profiles`** (everything that only exists for `is_lawyer = true` today)

| Column | Notes |
|---|---|
| user_id | PK / FK → users.id ON DELETE CASCADE |
| lightning_contact | |
| consultation_fee_sats | |
| onchain_address | |
| btcpay_url | |
| btcpay_store_id | |
| btcpay_api_key_enc | |
| nwc_connection_enc | |
| bolt12_offer | |
| probono_annual_limit | |
| approval_status | keep the existing CHECK (pending/approved/rejected) |
| rejection_feedback | |
| reviewed_at | |
| live_check_photo | |
| previously_approved | |

Notes for whoever implements this:

- `role` should mirror the free-text string already used by `Claims.role` in the Rust JWT layer
  (`authentication`), so the DB and the token agree on vocabulary.
- Every FK/read currently checking `is_lawyer`/`is_super_admin`/`is_paralegal` across `src-rust`
  and the frontend needs to move to `role = 'lawyer'` etc. — this is the real blast radius, not
  the schema change itself. A staged rollout (add `role` + backfill from the booleans, dual-write
  for one release, then drop the booleans) is safer than a single cutover.
- `uq_users_lawyer_approved` (partial unique index on `npub` where
  `is_lawyer = true AND approval_status = 'approved'`) needs to be rebuilt against
  `lawyer_profiles.approval_status` joined to `users.role = 'lawyer'`, or restated as a partial
  index on `lawyer_profiles` alone if `lawyer_profiles` only ever has rows for lawyers.
- `account_badges`/`lawyer_badges` FK to `users.npub` rather than `users.id` — inconsistent key
  style with the rest of the schema, but not something this split needs to touch.

## 4. Everything else — no changes proposed

`lawyer_practice_areas`, `lawyer_time_slots`, `pro_bono_codes`/`pro_bono_monthly_usage`,
`conversations`/`chat_messages`, `calendar_events`, `audit_logs`, `account_badges`,
`persona_tab_permissions`, `notifications`, `refresh_tokens`, `user_invites`,
`support_tickets`, `screening_submissions`, `affidavit_screening_submissions` are each
single-purpose with every non-key column dependent on that table's own PK — no partial or
transitive dependency issues found.

`lawyer_badges` and `tickets` look like dead legacy tables (superseded by `account_badges` and
`support_tickets` respectively) — worth confirming nothing still reads them and dropping, but
that's cleanup, not normalization.
