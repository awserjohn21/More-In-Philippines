# Current Schema & `users` Refactoring Proposal

Source: `webrtc/db/dump.sql` (36 tables, as of 2026-09-21, migrations 001-070). See `CLAUDE.md`'s
note on `db/migrations/` coordination before turning any part of this into a real migration.

**This doc is the implementation-status record.** `new-db-design.md` describes the schema we
intend to have, with no commentary about what is or isn't built. Everything about the gap —
what's live, what's only designed, what's legacy, and what breaks if you touch it — lives here.
[Section 5](#5-implementation-status-vs-new-db-designmd) is the summary of that gap.

Each table below is grouped by domain, with a one-line purpose note, its columns as a table, and
its keys/constraints as a bullet list underneath.

## Schema diagram (before refactor, 2026-09-30)

ER diagram of the live schema at migrations 001-072, saved before any refactor migration (073+)
was applied. It is the baseline for judging the refactor: the goal is fewer cross-table edges
fanning into `users` (lawyer-scoped tables should reference `lawyer_profiles`, not `users`) and
one consistent role vocabulary. An "after" diagram should be saved beside it as
`images/schema-after-refactor.png` once the last phase lands.

![Schema before refactor](images/schema-before-refactor.png)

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
| onchain_payment_id | integer | | |

- PRIMARY KEY (id)
- CHECK: status IN ('booked','unavailable','cancelled','pending')
- CHECK: end_time > start_time
- UNIQUE INDEX `ux_lawyer_time_slots_onchain_payment_id` ON (onchain_payment_id) WHERE NOT NULL
- `payment_session_id` + `uq_lawyer_time_slots_payment_session` are dangling: they point into
  `split_payment_sessions` and have zero code references. Drop them with that table.

**`booking_reschedule_requests`** (migration 063) — client proposes a new time for an existing
booking; the booking's own `start_time`/`end_time` don't move until the lawyer accepts.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| slot_id | bigint | NOT NULL | |
| requested_by_user_id | bigint | | |
| requested_start_time | timestamptz | NOT NULL | |
| requested_end_time | timestamptz | NOT NULL | |
| status | character varying(16) | NOT NULL | 'pending' |
| reason | text | | |
| decided_at | timestamptz | | |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| updated_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |

- PRIMARY KEY (id)
- CHECK `brr_status_check`: status IN ('pending','accepted','declined','withdrawn')
- CHECK `brr_valid_time_range`: requested_end_time > requested_start_time
- UNIQUE INDEX `ux_brr_one_pending_per_slot` ON (slot_id) WHERE status = 'pending'
- FOREIGN KEY (slot_id) → lawyer_time_slots(id) ON DELETE CASCADE
- FOREIGN KEY (requested_by_user_id) → users(id) ON DELETE SET NULL

**`refund_requests`** (migration 063) — "this booking needs a refund". The platform is
non-custodial, so refunds are lawyer-paid and platform-brokered; `amount_sats`/`original_rail`/
`original_payment_tier` are a snapshot because `invoices` rows are hard-deleted on expiry.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| slot_id | bigint | NOT NULL | |
| client_id | bigint | | |
| lawyer_id | bigint | | |
| original_rail | character varying(16) | NOT NULL | |
| original_payment_tier | text | | |
| amount_sats | bigint | NOT NULL | |
| source_invoice_id | integer | | |
| source_onchain_payment_id | integer | | |
| cancelled_by | character varying(16) | NOT NULL | |
| destination_lnaddr | text | | |
| refund_bolt11 | text | | |
| refund_payment_hash | text | | |
| verify_url | text | | |
| verification_method | text | | |
| nip57_zapper_pubkey | text | | |
| status | character varying(32) | NOT NULL | 'pending' |
| settled_at | timestamptz | | |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| updated_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |

- PRIMARY KEY (id)
- CHECK `rr_status_check`: status IN ('needs_client_lightning_address','pending','awaiting_payment','settled','cancelled')
- CHECK `rr_rail_check`: original_rail IN ('lightning','onchain')
- CHECK `rr_cancelled_by_check`: cancelled_by IN ('client','lawyer')
- UNIQUE INDEX `ux_rr_one_open_per_slot` ON (slot_id) WHERE status <> 'cancelled'
- FOREIGN KEYs: slot_id → lawyer_time_slots(id) CASCADE; client_id, lawyer_id → users(id) SET NULL
- Manual-proof rails (`payment_proof_key` set, or tier `lud16_manual_confirm`/`external_zap_only`)
  deliberately get no row — there's no automated verification for those.

**`referrals`** (migration 064) — lawyer-to-lawyer matter referral. The "matter" is a
`lawyer_time_slots` booking, since no case-file entity exists.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| referring_lawyer_id | integer | NOT NULL | |
| referred_to_lawyer_id | integer | NOT NULL | |
| booking_id | bigint | NOT NULL | |
| note | text | | |
| status | character varying(20) | NOT NULL | 'pending' |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| responded_at | timestamptz | | |

- PRIMARY KEY (id)
- CHECK `referrals_status_check`: status IN ('pending','accepted','declined')
- CHECK `referrals_distinct_lawyers_check`: referring_lawyer_id <> referred_to_lawyer_id
- UNIQUE `uq_referral_booking_recipient` (booking_id, referred_to_lawyer_id)
- FOREIGN KEY (booking_id) → lawyer_time_slots(id) ON DELETE CASCADE
- FOREIGN KEYs (both lawyer ids) → users(id), RESTRICT by default — an account with referral
  history can't be silently erased out from under one

**`approval`** — **live, and misnamed.** Not lawyer-account approval: this is a *pro-bono
request* aimed at a specific lawyer, carrying up to two supporting documents, which that lawyer
approves or rejects. Written by `api/aws.rs` from a `ProBonoDocs` payload; decided by
`database_admin.rs`'s `approve_request`/`reject_request` (`WHERE id = $1 AND lawyer_id = $2`);
access-checked by document key in `api/aws.rs:303`. Note it records no requesting client — the
reason the newer pro-bono form had to land on `screening_submissions.form_data` instead.
`new-db-design.md` calls this `probono_requests`.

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

**`conversations`** — 1:1 pairing for the in-room session chat. (Despite `CLAUDE.md` describing
this as MLS pairing, the MLS chat has no tables at all — see [Section 5](#5-implementation-status-vs-new-db-designmd).)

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
- UNIQUE (sha256)
- FOREIGN KEY (uploader_user_id) → users(id) ON DELETE CASCADE
- FOREIGN KEY (conversation_id) → conversations(id) ON DELETE SET NULL
- Partial indexes `blobs_live_last_accessed_idx` (WHERE withdrawn_at IS NULL),
  `blobs_withdrawn_at_idx` (WHERE withdrawn_at IS NOT NULL) — migration 060

**`rooms`** — video/document session rooms. `room_id` **is** the owning lawyer's `users.id`
(one room per lawyer), which is why the PK doubles as the FK.

| Column | Type | Nullable | Default |
|---|---|---|---|
| room_id | integer | NOT NULL | |
| room_name | character varying(255) | NOT NULL | |
| user_count | integer | NOT NULL | |
| active | boolean | NOT NULL | false |
| session_epoch | integer | NOT NULL | 1 |

- FOREIGN KEY (room_id) → users(id) ON DELETE CASCADE

**`room_admissions`** (migration 054) — time-boxed admission of a participant to a room.

| Column | Type | Nullable | Default |
|---|---|---|---|
| room_id | integer | NOT NULL | |
| user_id | integer | NOT NULL | |
| admitted_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| expires_at | timestamptz | NOT NULL | |

- PRIMARY KEY (room_id, user_id)
- FOREIGN KEY (room_id) → rooms(room_id) ON DELETE CASCADE
- FOREIGN KEY (user_id) → users(id) ON DELETE CASCADE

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
| form_data | jsonb | | |

- PRIMARY KEY (id)
- CHECK: processing_state IN ('queued','running','completed','failed')
- CHECK: status IN ('pending','approved','rejected')
- FOREIGN KEY (client_id) → users(id) ON DELETE CASCADE
- FOREIGN KEY (lawyer_id) → users(id) ON DELETE CASCADE
- `form_data` (migration 059): the pro-bono request form. NULL = plain certificate-of-indigency
  submission; that nullability is the discriminator. Read-only in the main backend
  (`api/screening.rs:117`) — nothing in `src-rust` writes it.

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
| nip58_award_event_id | character varying(64) | | |
| nip58_badge_coordinate | character varying(128) | | |
| nostr_delivery_status | character varying(20) | NOT NULL | 'pending' |
| nostr_delivery_attempts | integer | NOT NULL | 0 |
| nostr_last_attempt_at | timestamptz | | |
| nostr_next_attempt_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| nostr_last_error | text | | |

- PRIMARY KEY (id)
- CHECK: badge_type IN ('lawyer','paralegal','super_admin')
- CHECK: nostr_delivery_status IN ('pending','in_flight','delivered','failed','abandoned')
- FOREIGN KEY (npub) → users(npub) ON DELETE CASCADE
- UNIQUE INDEX `uq_account_badges_active` ON (npub) WHERE revoked_at IS NULL
- `nip58_*` (migration 067) is additive NIP-58 dual-publish alongside the authoritative kind
  30777. `nostr_*` (migration 069) is the relay delivery outbox. Note: 069 added no index on
  `nostr_next_attempt_at` despite the poll-worker pattern — unlike `support_tickets`, which has
  a partial index for exactly this.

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
- CHECK: github_delivery_status IN ('pending','in_flight','delivered','failed','abandoned','skipped')
- FOREIGN KEY (reporter_user_id) → users(id) ON DELETE SET NULL
- Partial index `idx_support_tickets_github_outbox` ON (github_next_attempt_at)
  WHERE github_delivery_status IN ('pending','failed')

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

**`host_group_roster_state`** (migration 068) / **`host_org_directory_state`** (migration 070) —
singleton bookkeeping for the Host's two published Nostr directory events: the NIP-51 kind-30000
group roster, and the kind-30778 maintainer-signed Global Server Directory entry. Event content
comes from env (`HOST_ORG_SLUG`/`_NAME`/`_URL`); these only record what was last published.
Written by `services/nostr_roster.rs` + `api/host_group_roster.rs`, and
`services/nostr_org_directory.rs:107-110` respectively.

| Table | Column | Type | Nullable | Default |
|---|---|---|---|---|
| host_group_roster_state | id | smallint | NOT NULL | 1 |
| | last_event_id | text | | |
| | last_published_at | timestamptz | | |
| | member_count | integer | NOT NULL | 0 |
| | updated_by_user_id | integer | | |
| host_org_directory_state | id | smallint | NOT NULL | 1 |
| | last_event_id | text | | |
| | last_published_at | timestamptz | | |
| | updated_by_user_id | integer | | |

- Both: PRIMARY KEY (id); CHECK (id = 1) — singleton, seeded by the migration's own
  `INSERT ... ON CONFLICT DO NOTHING`
- Both: FOREIGN KEY (updated_by_user_id) → users(id) ON DELETE SET NULL

**`tickets`** — **live, and misnamed. Not a drop candidate** (an earlier revision of this doc
said it was — that was wrong). Unrelated to `support_tickets`: this holds per-lawyer case
documents, with `docs` carrying the Quill HTML loaded into the shared Y.js editor. Read at
`database/database_admin.rs:463-481` via a compile-time `query_as!`, routed as `GET /db_api/data`
(`main.rs:1102`), deleted in `api/user_deletion.rs:148`; consumed by `Admin/AdminMain.tsx`
("Notices") and `Admin/Sidebar/Sidebar.tsx` (in-session document picker); asserted by
`postman/collections/db_api.json` in CI; holds 22 rows of real Quill HTML.
`new-db-design.md` calls this `case_documents`.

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

An earlier revision of this section claimed `lawyer_badges` and `tickets` were both dead legacy
tables worth dropping. **Half of that was wrong** — `tickets` is live and load-bearing. The
verified drop list is in [Section 6](#6-legacy--drop-candidates).

## 5. Implementation status vs. `new-db-design.md`

`new-db-design.md` is written as a pure design — it describes the schema we intend to have and
deliberately says nothing about what exists today. This section is the gap between the two.

### Designed but not built — tables

Built so far: `practice_areas` and `platform_payment_config` (075), and `matters` (076); see the
"Built" sections below. The rest do not exist in `dump.sql` or any migration:

| Designed table | Where its data lives today |
|---|---|
| `lawyer_profiles` | the 14 lawyer-only columns on `users` |
| `lawyer_payment_methods` | `users.onchain_address`, `btcpay_*`, `nwc_connection_enc`, `bolt12_offer` |
| `lawyer_approval_requests` | `users.approval_status`, `rejection_feedback`, `reviewed_at`, `live_check_photo`, `previously_approved` |
| ~~`practice_areas`~~ | **built (075)** — see "Built: expand phase of 075" below |
| ~~`platform_payment_config`~~ | **built (075)** — see below |
| `slot_payments` | the five payment-rail columns on `lawyer_time_slots` |
| ~~`matters`~~ | **built (076)** — see "The case/matter entity" below |

`lawyer_profiles`, `lawyer_payment_methods` and `lawyer_approval_requests` are all part of the
one `users` split described in Sections 2-3; the others are independent.

### Built: expand phase of 075 (2026-09-30)

`practice_areas` is seeded with the original eight areas and is now the only vocabulary: it
replaced a const in `database_admin.rs`, `src/constants/practiceAreas.ts` (deleted) and a
slug→label map in `Client/Home.tsx`. `GET /db_api/practice_areas` (public) serves it; every picker
and filter reads it through `Utils/practiceAreas.ts`. `lawyer_practice_areas.practice_area_id` →
`practice_areas(id) ON DELETE RESTRICT`, `UNIQUE (lawyer_id, practice_area_id)`. The API still
speaks area *names* (`?specialization=Litigation`, `practice_areas: ["Litigation"]`), so nothing
downstream changed shape. `PUT /db_api/user/practice_areas` stays PUT but now applies a diff, so a
kept area keeps its `id` and `created_at`. The client home filter gains a **Bankruptcy** chip it
never had.

`platform_payment_config` is a singleton recording the platform's receiving wallet. **The
`PLATFORM_WALLET` env var is still the source of truth**: the paywall reconciles the row to it on
every start, never fatally. Worth knowing: the wallet was write-only — copied onto every invoice,
never read back, and the platform fee is forced to 0 — so nothing consumes this table yet.

**Expand/contract, not drop.** `deploy-migrate.sh` requires migrations to stay additive so an image
can be rolled back onto the new schema, so 075 only *adds*. Still present, now nullable, and no
longer written by new code: `lawyer_practice_areas.practice_area` (with its old unique index
`uq_lawyer_practice_areas_lawyer_area`) and `invoices.platform_wallet`. **A later contract
migration must drop both**, once no image that reads them can be rolled back to. The same rule
applies to every remaining phase that moves a column.

### The case/matter entity — built: expand phase of 076 (2026-09-30)

There used to be no row saying "this client's case, handled by this lawyer", and three features
worked around that in three different ways (`referrals` used a booking as a stand-in, `tickets`
was scoped to `lawyer_id` with the client implicit, `approval` recorded no client at all). The
frontend worked around it too: the Clients tab fetched every booking and grouped it by
`client_id` in the browser. `matters` (client, the lawyer handling it *now*, title, status) now
carries all of it.

| Designed change | State after 076 |
|---|---|
| `matters` table | **built.** Backfilled with one matter per (lawyer, client) pair that has a booked slot — the set the Clients tab used to derive in the browser. |
| `lawyer_time_slots.matter_id` (nullable) | **built**, backfilled, and kept true by trigger `trg_booking_attach_matter`: a slot that becomes `booked` for a client joins their open matter with that lawyer or opens one. A trigger because both the main backend and the paywall book slots. |
| `referrals.matter_id` replaces `booking_id` | **built.** `matter_id` added and backfilled; `booking_id` kept, nullable. Accepting a referral now **moves `matters.lawyer_id`** to the recipient (the referral is the audit trail). |
| `probono_requests.client_id` + nullable `matter_id` | **built** as a rename of `approval`. `store_probono_docs` now records the caller as `client_id`; approving opens a matter; rejecting a request that already opened one is a 409. |
| `case_documents.matter_id`, no `lawyer_id` | **built** as a rename of `tickets`, `matter_id` nullable, `lawyer_id` kept. Read path is `COALESCE(matters.lawyer_id, case_documents.lawyer_id)`, so a document follows its matter when a referral hands it over. |

Old names survive as **views** (`approval`, `tickets`) so an image rolled back onto the new schema
keeps working; plain single-table views are auto-updatable, so selects, inserts and updates pass
through. Frontend: the Clients tab now reads `GET /api/matters`, whose per-matter statistics
(consultations, last/next, awaiting confirmation) are computed in SQL and were checked against the
old browser grouping with zero mismatches; the Counsel referral picker lists open matters.

**Behaviour changes to be aware of**

- **Accepting a referral moves the matter.** The previous code deliberately moved nothing, for a
  stated reason: the client paid the referring lawyer and no fee-split mechanism exists, so handing
  over the case does not hand over the money. The schema design specifies the move, so it now
  happens, in one transaction, refused with 409 `MATTER_NOT_AVAILABLE` if the matter has already
  moved on. The UI says plainly that no money moves. Whether and how the two lawyers settle the
  fee remains unbuilt.
- **A lawyer who is handling matters cannot be hard-deleted** (409 `ACCOUNT_HAS_MATTERS`;
  `matters.lawyer_id` is RESTRICT by design). Because matters are created automatically from
  bookings, this now covers any lawyer who has ever had a booked client. There is no
  reassign-matters tool other than referring them on.
- There is **no UI or endpoint to rename or close a matter**, and none to create a case document
  (`case_documents` has never had an insert path). Both are left as they were.

**Pending contract migration (blocked on a decision).** Dropping the two views, `referrals.booking_id`
(and `uq_referral_booking_recipient`), and `case_documents.lawyer_id` is mechanical. Tightening to
the design's `NOT NULL` is not: `probono_requests.client_id` has **5 legacy rows with no client**
(random-UUID document keys, nothing recoverable), and `case_documents.matter_id` has **22 legacy
rows** that carry only a `lawyer_id`. Options: delete the legacy rows, invent an "Unfiled" matter
per lawyer to hold them, or amend the design to keep those columns nullable.

### Designed but not built — renames

| Live name | Designed name | Notes |
|---|---|---|
| ~~`approval`~~ | `probono_requests` | **done (076)** — it's the pro-bono request table, not lawyer approval |
| ~~`tickets`~~ | `case_documents` | **done (076)** — per-lawyer case material, unrelated to `support_tickets` |
| role `super_admin` | `host` | matches the "Host Dashboard" / `HOST_*` vocabulary already used everywhere else |
| role `tech_admin` | `tech` | reserved only — see below |

`approval` → `probono_requests` and `tickets` → `case_documents` were done in 076, each leaving a
compatibility view under the old name. Renaming `tickets` was **not** a cleanup: it is
compile-time-bound via `query_as!`, routed, and consumed by two frontend surfaces and a CI
collection, so it was a coordinated migration + `dump.sql` + Rust + TS + Postman change. The HTTP
paths (`/db_api/approvals`, `/db_api/data`) deliberately keep their names.

### The `tech` role is reserved, not real

`new-db-design.md` keeps `tech` in `users.role` and in four CHECK lists. **No live constraint
accepts it.** Migration 045 removed the persona, converted every account and unredeemed invite
to `paralegal`, and narrowed each CHECK:

| Table | Live CHECK today |
|---|---|
| `admin_persona_profiles.role` | `('paralegal')` |
| `user_invites.invited_role` | `('paralegal')` |
| `persona_tab_permissions.role` | `('super_admin','paralegal')` |
| `support_tickets.reporter_role` | `('client','lawyer','paralegal','super_admin')` |

Reintroducing `tech` means widening all four plus `dump.sql`, and deciding what the persona can
actually do — it has no tabs in `TAB_ELIGIBILITY` and no ticket board to operate any more.

### Referential integrity the design assumes and live lacks

Nine FKs in the design are written against `lawyer_profiles(user_id)`; live they all point at
`users(id)`. That's a mechanical consequence of the un-built split, not a real divergence.

Three were genuinely missing at any target. **Fixed by migration 073** (2026-09-30), each as
`FOREIGN KEY (lawyer_id) REFERENCES users(id) ON DELETE CASCADE`, re-pointed at
`lawyer_profiles(user_id)` when that table exists:

- `invoices.lawyer_id`
- `btcpay_onchain_payments.lawyer_id`
- `tickets.lawyer_id`

`api/user_deletion.rs` still deletes these by hand on purpose — the shared DB lags the migration
set, and new code on a database without 073 would otherwise orphan rows. Remove those three
statements once every database has 073.

The design also adds constraints live is missing: `UNIQUE (sha256)` on `blobs`, `UNIQUE
(user_a_id, user_b_id)` on `conversations`, the `chat_messages.conversation_id` FK, both
`btcpay_onchain_payments` UNIQUEs, `pro_bono_codes.screening_submission_id`, and two
`pro_bono_monthly_usage` FKs. (Several of these do exist live but were missing from the doc —
they're listed here only where live genuinely lacks them.)

### Unresolved: what `conversations`/`chat_messages` actually back

`CLAUDE.md` describes `conversations(user_a_id, user_b_id)` as MLS chat pairing. The code
disagrees: MLS has **no** database tables — its state is client-side (`mlsEngine.ts`,
`mlsStateCache.ts`) and its ciphertext travels over Nostr relays. `conversations` and
`chat_messages` are read and written only by the AES-256-GCM in-room session chat
(`services/message_crypto.rs`, `websockets/chat.rs`, `api/chat.rs`). Both docs now describe them
as the session chat; `CLAUDE.md` should be reconciled by whoever owns chat.

### Notification types are unenforced on both sides

`notifications.notif_type` has no CHECK (dropped by migration 057 — a rejected insert used to
roll back the whole booking it was attached to). The vocabulary lives in a Rust enum
(`services/notifications.rs:25-47`, 11 values), but the paywall crate emits two more as bare
literals — `onchain_success` and `refund_settled` — so the real domain is 13. The frontend
mirrors the list by hand in `Utils/notificationsApi.ts`. Nothing keeps the three in sync; only a
Postman allowlist assertion catches drift.

## 6. Legacy — dropped (migrations 073 / 074, 2026-09-30)

Split in two so the safe half can reach shared without the destructive half:
`073_lawyer_fks_and_badge_backfill.sql` is additive; `074_drop_legacy_tables.sql` is not, and is
**withheld from the shared LAN DB** (see `SHARED_DB_CATCHUP.md`).

### `split_payment_sessions` — dropped by 074

No insert, select or update anywhere; the only reference was a defensive `DELETE` behind a
`to_regclass` check in `api/user_deletion.rs`, now removed. 074 also drops
`lawyer_time_slots.payment_session_id` and `uq_lawyer_time_slots_payment_session`, which pointed
into it with zero code references. Shared holds **19 real rows** and **8** `payment_session_id`
values, which is why 074 is not applied there. `002_attorney_confirmed_bookings.sql` is now
guarded so it no longer fails on a database without the table.

### `lawyer_badges` — backfilled by 073, dropped by 074

Superseded by `account_badges` (018). The table held 14 rows, three of which — npubs
`npub1m06uyl6…`, `npub19m8l9f4…`, `npub1jr3jq35…`, all approved lawyers — had no
`account_badges` counterpart because 018's one-time copy ran before they were badged; they
already 404'd on `GET /api/account/badge`. 073 copies them (only npubs with *no* `account_badges`
row at all, so a deliberately revoked badge is never resurrected). They have no `nostr_event_id`,
so the outbox worker publishes them to relays once the backend runs. 074 refuses to drop the
table while any such row remains. Migration 034's bare `UPDATE … FROM lawyer_badges` is now
guarded, so `psql -v ON_ERROR_STOP=1` no longer aborts it mid-file.

Also removed: `webrtc/db/004_lawyer_badges.sql`, the stale comments in `api/user_deletion.rs`,
and the stale claims in `docs/screening/AFFIDAVIT_OF_LAWYER_SCREENING.md` and
`docs/badges/lawyer-badge-architecture.md`.

### Not a drop candidate

`tickets` — see Section 1. Live on both read and write paths, two frontend consumers, CI-asserted,
22 rows of real data. (Renamed to `case_documents` in phase 3, not dropped.)

## 7. Migration housekeeping

- **Numbering as of 2026-09-30:** 001–076 present. 066 is `session_documents`, 071
  `host_branding`, 072 `user_guided_tour`. (An earlier revision said 066 was unclaimed; it was
  taken once `UI/UX-Rework` merged.) Re-`git fetch` and check every branch before claiming a
  number (issue #253).
- Pre-existing gaps at **028** and **030**; duplicate-numbered pair at **050**
  (`050_blossom_attachments.sql`, `050_ticket_attached_logs.sql`).
- `SHARED_DB_CATCHUP.md` now has sections for 070–076.
- **Three artifacts per schema change, not two:** the migration, the hand-maintained appendix at
  the end of `webrtc/db/dump.sql`, and `webrtc/db/schema.sql`, which is *generated* from
  `dump.sql` by `python3 webrtc/scripts/make-schema.py` (deployments load it; CI fails if the
  committed copy drifts). Re-run the script and commit both files.
- **The deploy VM applies `db/migrations/*.sql` automatically on merge to `main`**
  (`deploy-migrate.sh`, each file in one transaction). That is why 002 and 034 needed guards:
  an unguarded reference to a dropped table aborts the file and blocks the deploy.
- Eight old migrations (007, 008, 013, 019, 021, 022, 024, 036) already fail when replayed on
  top of the current `dump.sql`; CI tolerates it with `|| true`. Phase 1 adds none.
- Three paywall e2e tests (`btcpay_db_e2e` ×2, `invoice_service_e2e::check_expiration…`) fail
  independently of the schema: they build their own `TEMP` tables with `TIMESTAMP` columns that
  shadow the real `timestamptz` ones. Confirmed identical on a database without 073/074.
