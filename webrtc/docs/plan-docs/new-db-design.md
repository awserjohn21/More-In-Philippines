# Profile-related tables

## **`users`** - identity + fields common to every role
| Column | Type | Nullable | Default |
|---|---|---|---|
| id | integer | NOT NULL | |
| npub | text | NOT NULL | |
| geohash | character varying | | |
| role | enum('client', 'lawyer', 'paralegal', 'tech_admin','super_admin') | NOT NULL | |
| profile_pic_url | text | | |
| lightning_contact | text | | |
| created_at | timestamptz | NOT NULL | now() |
| last_login_at | timestamptz | | |
| deactivated_at | timestamptz | | |
| deactivated_by_user_id | integer | | |

- PRIMARY KEY (id); UNIQUE (npub)
- FOREIGN KEY (deactivated_by_user_id) → users(id) ON DELETE SET NULL

> Notes: `tech_admin` role is preserved just in case.

## **`lawyer_payment_methods`** - payment information available for lawyer
| Column | Type | Nullable | Default |
|---|---|---|---|
| user_id | integer | NOT NULL | |
| onchain_address | text | | |
| btcpay_url | text | | |
| btcpay_store_id | text | | |
| btcpay_api_key_enc | bytea | | |
| nwc_connection_enc | bytea | | |
| bolt12_offer | text | | |

- PRIMARY KEY (user_id);
- FOREIGN KEY (user_id) → lawyer_profiles(user_id) ON DELETE CASCADE

## **`lawyer_profiles`** - lawyer-specific profile data
| Column | Type | Nullable | Default |
|---|---|---|---|
| user_id | integer | NOT NULL | |
| consultation_fee_sats | integer | | 1000 |
| probono_annual_limit | integer | NOT NULL | 60 |

- PRIMARY KEY (user_id);
- FOREIGN KEY (user_id) → users(id) ON DELETE CASCADE

## **`lawyer_approval_requests`** - requests for lawyer approval
| Column | Type | Nullable | Default |
|---|---|---|---|
| id | integer | NOT NULL | |
| user_id | integer | NOT NULL | |
| approval_status | character varying(20) | NOT NULL | 'approved' |
| rejection_feedback | text | | |
| reviewed_at | timestamptz | | |
| live_check_photo | text | | |
| previously_approved | boolean | NOT NULL | false |

- PRIMARY KEY (id);
- FOREIGN KEY (user_id) → lawyer_profiles(user_id) ON DELETE CASCADE

## **`practice_areas`** — lookup table of practice-area tags. Both lawyers and admins can add a
new tag freely (it's just a row insert, not a migration); an admin can delete a tag, but only
after reassigning any lawyers still using it, since deleting isn't allowed to silently strip a
tag out from under them.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| name | character varying(64) | NOT NULL | |
| created_by_user_id | integer | | |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |

- PRIMARY KEY (id)
- UNIQUE (name)
- FOREIGN KEY (created_by_user_id) → users(id) ON DELETE SET NULL

> Note: `created_by_user_id` records who added the tag (a lawyer self-adding one, or an admin) —
> NULL for the original system-seeded areas. No separate "is custom" flag is needed; that's
> already derivable from whether `created_by_user_id` is set.

**`lawyer_practice_areas`** — one row per practice-area tag a lawyer has.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| lawyer_id | integer | NOT NULL | |
| practice_area_id | bigint | NOT NULL | |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |

- PRIMARY KEY (id)
- UNIQUE (lawyer_id, practice_area_id)
- FOREIGN KEY (lawyer_id) → lawyer_profiles(user_id) ON DELETE CASCADE
- FOREIGN KEY (practice_area_id) → practice_areas(id) ON DELETE RESTRICT

> Note: `ON DELETE RESTRICT` (not CASCADE) is the enforcement point for the "reassign lawyers to
> a different area before deleting" rule on `practice_areas` above — a `practice_areas` row
> can't be deleted while any `lawyer_practice_areas` row still references it. This design
> supersedes migration 039's `practice_area character varying(64)` free-text column (validated
> only in application code against a hardcoded 8-value list) — a **proposed target-design
> change**, not current DB state.

## **`admin_persona_profiles`** — paralegal-specific profile (name, department), already split out of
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
- CHECK: role IN ('paralegal', 'tech_admin')
- FOREIGN KEY (user_id) → users(id) ON DELETE CASCADE

## **`user_invites`** — invite-link based Paralegal account creation.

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
- CHECK: invited_role IN ('paralegal', 'tech_admin')
- CHECK: status IN ('pending','used','expired','revoked')
- FOREIGN KEY (created_by_user_id) → users(id) ON DELETE SET NULL

## **`refresh_tokens`** — JWT refresh token store.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| user_id | bigint | NOT NULL | |
| token_hash | text | NOT NULL | |
| expires_at | timestamptz | NOT NULL | |
| created_at | timestamptz | NOT NULL | now() |

- PRIMARY KEY (id)
- FOREIGN KEY (user_id) → users(id) ON DELETE CASCADE

# General utility tables

## **`notifications`** — in-app notifications.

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
- UNIQUE INDEX `idx_notifications_dedupe` ON (recipient_user_id, notif_type, reference_id)

## **`calendar_events`** — unavailability blocks, notes, tasks (FullCalendar-backed).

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

## **`support_tickets`** — universal ticket filing → GitHub issue outbox.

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
- CHECK: reporter_role IN ('client','lawyer','paralegal','tech_admin','super_admin')
- CHECK: severity IN ('critical','grave','serious','normal','minor','wishlist')
- CHECK: target_repo IN ('maintainer','host')
- FOREIGN KEY (reporter_user_id) → users(id) ON DELETE SET NULL

## **`host_github_config`** — singleton: GitHub token/repo config for the outbox worker.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | smallint | NOT NULL | 1 |
| repo_url | text | | |
| api_token_enc | bytea | | |
| updated_by_user_id | integer | | |
| updated_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |

- CHECK (id = 1) — singleton row
- FOREIGN KEY (updated_by_user_id) → users(id) ON DELETE SET NULL


# Lawyer-specific action tables

## **`lawyer_time_slots`** — booking slots (available/booked/pending/cancelled).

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

- PRIMARY KEY (id)
- CHECK: status IN ('booked','unavailable','cancelled','pending')
- CHECK: end_time > start_time

> Note: payment-rail settlement fields (`payment_tier`, `lightning_payment_hash`,
> `payment_proof_key`, `invoice_id`, `onchain_payment_id`) moved to `slot_payments` below —
> they were mutually exclusive per row (only one or two ever non-NULL depending on the payment
> rail used) and grew a new nullable column with every rail added, mixing payment-settlement
> concerns into a table whose job is booking/scheduling. This is a **proposed target-design
> change**; the live schema still has all five columns directly on `lawyer_time_slots`.

## **`slot_payments`** — 1:1 payment-settlement detail for a booking, split out of
`lawyer_time_slots` so a new payment rail doesn't mean another nullable column on the core
scheduling table.

| Column | Type | Nullable | Default |
|---|---|---|---|
| slot_id | bigint | NOT NULL | |
| payment_tier | character varying(32) | | |
| lightning_payment_hash | text | | |
| payment_proof_key | text | | |
| invoice_id | integer | | |
| onchain_payment_id | integer | | |

- PRIMARY KEY (slot_id)
- FOREIGN KEY (slot_id) → lawyer_time_slots(id) ON DELETE CASCADE
- UNIQUE INDEX `ux_slot_payments_onchain_payment_id` ON (onchain_payment_id) WHERE onchain_payment_id IS NOT NULL

## **`booking_reschedule_requests`** — client-proposed reschedule of an existing booking; the
booking's actual `start_time`/`end_time` only change once the lawyer accepts.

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
- CHECK: status IN ('pending','accepted','declined','withdrawn')
- CHECK: requested_end_time > requested_start_time
- UNIQUE partial INDEX `ux_brr_one_pending_per_slot` ON (slot_id) WHERE status = 'pending'
- FOREIGN KEY (slot_id) → lawyer_time_slots(id) ON DELETE CASCADE
- FOREIGN KEY (requested_by_user_id) → users(id) ON DELETE SET NULL

## **`refund_requests`** — lightweight "this booking needs a refund" record. The platform is
non-custodial (Lightning money always lands with the lawyer; on-chain funds are forwarded to
the lawyer within ~60s), so refunds are lawyer-paid and platform-brokered — the platform never
takes custody of the refund either. `amount_sats`/`original_rail`/`original_payment_tier` are a
snapshot, not a live join, since `invoices` rows are hard-deleted on expiry. Manual-proof
payment tiers (`payment_proof_key` set, or `lud16_manual_confirm`/`external_zap_only`)
intentionally get no row here — there is no automated verification for that rail.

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
| status | character varying(32) | NOT NULL | 'pending' |
| settled_at | timestamptz | | |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| updated_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| nip57_zapper_pubkey | text | | |

- PRIMARY KEY (id)
- CHECK: status IN ('needs_client_lightning_address','pending','awaiting_payment','settled','cancelled')
- CHECK: original_rail IN ('lightning','onchain')
- CHECK: cancelled_by IN ('client','lawyer')
- UNIQUE partial INDEX `ux_rr_one_open_per_slot` ON (slot_id) WHERE status <> 'cancelled'
- FOREIGN KEY (slot_id) → lawyer_time_slots(id) ON DELETE CASCADE
- FOREIGN KEY (client_id) → users(id) ON DELETE SET NULL
- FOREIGN KEY (lawyer_id) → users(id) ON DELETE SET NULL

## **`referrals`** — lawyer-to-lawyer matter referral, backing the Counsel tab's "Refer a
matter" button. Models a referral as (referring lawyer, referred-to lawyer, one of the
referring lawyer's own bookings, note) — the booking stands in for "the matter", since no
case-file entity exists in the schema yet (deliberately not invented for this button alone).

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
- CHECK: status IN ('pending','accepted','declined')
- CHECK: referring_lawyer_id <> referred_to_lawyer_id (no self-referral)
- UNIQUE (booking_id, referred_to_lawyer_id) — the same matter can't be referred to the same
  colleague twice; re-referring to a *different* colleague after a decline stays allowed
- FOREIGN KEY (referring_lawyer_id) → users(id) — RESTRICT (default), not CASCADE, so an
  account with referral history can't be silently erased out from under one
- FOREIGN KEY (referred_to_lawyer_id) → users(id) — RESTRICT (default)
- FOREIGN KEY (booking_id) → lawyer_time_slots(id) ON DELETE CASCADE

## **`screening_submissions`** — certificate-of-indigency ML screening.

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
- FOREIGN KEY (lawyer_id) → lawyer_profiles(user_id) ON DELETE CASCADE

# Superadmin-specific action tables
## **`affidavit_screening_submissions`** — ML-screened affidavit-of-lawyer submissions.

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
- FOREIGN KEY (lawyer_id) → lawyer_profiles(user_id) ON DELETE CASCADE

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
- CHECK: role IN ('super_admin','paralegal', 'tech_admin')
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
- CHECK: category IN ('auth','account_admin','ticket','sla','badge','session','attachment','other')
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

- PRIMARY KEY (id)
- CHECK: badge_type IN ('lawyer','paralegal','super_admin')
- FOREIGN KEY (npub) → users(npub) ON DELETE CASCADE
- UNIQUE INDEX `uq_account_badges_active` ON (npub) WHERE revoked_at IS NULL

> Note: `nip58_award_event_id`/`nip58_badge_coordinate` are additive, best-effort NIP-58
> dual-publish support (kind-8 Badge Award id + the Host's kind-30009 Badge Definition
> coordinate) alongside the existing authoritative kind-30777 badge — both nullable, set once
> per lawyer.

## **`lawyer_cleanup_worker_config`** / **`lawyer_cleanup_breaker_episode`** — singleton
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

# Payments

## **`invoices`** — Lightning invoice-based bookings (lawyer/platform fee split).

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | integer | NOT NULL | |
| lawyer_id | integer | NOT NULL | |
| lawyer_wallet | text | NOT NULL | |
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
- FOREIGN KEY (lawyer_id) → lawyer_profiles(user_id) ON DELETE CASCADE

> **3NF pass over this table:**
> - `platform_wallet` was dropped from here — it was the same value on every row (not
>   functionally dependent on `id`, `lawyer_id`, or anything else in the row), a pure
>   redundant constant rather than an invoice fact. Moved to a new singleton config table,
>   `platform_payment_config` (below), same pattern as `host_github_config`.
> - `lawyer_wallet` and `amount_forwarded_to_lawyer_sats` are left as-is even though they're
>   technically transitive/derivable (`lawyer_wallet` via `lawyer_id → lawyer_payment_methods`;
>   `amount_forwarded_to_lawyer_sats` = `total_amount_sats - platform_fee_sats`). This is
>   deliberate, not an oversight: `invoices` is a payment ledger, and a ledger row must freeze
>   what the wallet/amounts *were at the time of that invoice* — if a lawyer changes their
>   wallet or a fee formula changes later, historical invoices must not silently change with
>   them. Same snapshot-over-live-join reasoning already documented on `refund_requests`
>   (migration 063) for exactly this reason.

## **`platform_payment_config`** — singleton: the platform's own receiving wallet for the
Lightning fee split. Extracted out of `invoices` (see note above) since it was a constant
repeated on every row, not a fact about any individual invoice.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | smallint | NOT NULL | 1 |
| platform_wallet | text | NOT NULL | |
| updated_by_user_id | integer | | |
| updated_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |

- CHECK (id = 1) — singleton row
- FOREIGN KEY (updated_by_user_id) → users(id) ON DELETE SET NULL

## **`btcpay_onchain_payments`** — BTCPay on-chain payment tracking.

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
- FOREIGN KEY (lawyer_id) → lawyer_profiles(user_id) ON DELETE CASCADE

## **`pro_bono_codes`** / **`pro_bono_monthly_usage`** — pro-bono code issuance and usage-cap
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
- pro_bono_codes: FOREIGN KEY (lawyer_id) → lawyer_profiles(user_id) ON DELETE CASCADE
- pro_bono_codes: FOREIGN KEY (used_by_user_id) → users(id) ON DELETE SET NULL
- pro_bono_codes: FOREIGN KEY (reserved_client_id) → users(id) ON DELETE SET NULL
- pro_bono_monthly_usage: PRIMARY KEY (id); FOREIGN KEY (lawyer_id) → lawyer_profiles(user_id) ON DELETE CASCADE

# Chat & collaboration

## **`conversations`** — 1:1 MLS chat conversation pairing.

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

## **`chat_messages`** — encrypted-at-rest in-room session chat 

- (AES-256-GCM; **not** the MLS chat, which never touches the DB in plaintext or ciphertext content).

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

## **`blobs`** — chat attachment metadata (Blossom protocol), lifecycle-tracked.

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

## **`rooms`** — video/document session rooms.

| Column | Type | Nullable | Default |
|---|---|---|---|
| room_id | integer | NOT NULL | |
| room_name | character varying(255) | NOT NULL | |
| user_count | integer | NOT NULL | |
| active | boolean | NOT NULL | false |

- FOREIGN KEY (room_id) → users(id) ON DELETE CASCADE
