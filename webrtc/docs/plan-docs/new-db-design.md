# Profile-related tables

## **`users`** - identity + fields common to every role
| Column | Type | Nullable | Default |
|---|---|---|---|
| id | integer | NOT NULL | |
| npub | text | NOT NULL | |
| geohash | character varying | | |
| role | enum('client', 'lawyer', 'paralegal', 'tech','host') | NOT NULL | |
| profile_pic_url | text | | |
| lightning_contact | text | | |
| created_at | timestamptz | NOT NULL | now() |
| last_login_at | timestamptz | | |
| deactivated_at | timestamptz | | |
| deactivated_by_user_id | integer | | |
| tours_completed | text[] | NOT NULL | '{}' |

- PRIMARY KEY (id); UNIQUE (npub)
- FOREIGN KEY (deactivated_by_user_id) → users(id) ON DELETE SET NULL

> Notes: `tech` role is preserved just in case.

> Note: `tours_completed` records which guided tours the account has already seen, so each is
> shown once. It is an array of role names (`'client'`, `'lawyer'`, `'paralegal'`, `'host'`), not a
> boolean, because a client can be promoted to lawyer on the same row and would otherwise never see
> the lawyer tour. It lives on `users` because it applies to every role. When the `super_admin` →
> `host` rename lands, existing `'super_admin'` entries must be rewritten to `'host'`, or every Host
> sees the tour again. Accounts that existed when it was introduced were backfilled as having seen
> every tour, so only accounts created afterwards start empty.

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
- CHECK: probono_annual_limit > 0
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
- UNIQUE (user_id)
- CHECK: approval_status IN ('pending','approved','rejected')
- FOREIGN KEY (user_id) → lawyer_profiles(user_id) ON DELETE CASCADE

> Note: one row per lawyer — the *current* approval state, not a history. Per-attempt history
> already lives in `affidavit_screening_submissions` (resubmission after rejection is capped at
> three attempts, enforced server-side under an advisory lock), and every reader treats approval as
> a single current state. Allowing many rows per lawyer would force each of the ~90
> `approval_status` call sites to pick "the latest row" for no gain. Only lawyers have a row here:
> approval gating applies to lawyers alone, so clients, paralegals and hosts never do.

> Note: `previously_approved` is a one-way latch — once a lawyer has been approved even once it
> stays true through any later rejection. It is what keeps an approved-then-rejected lawyer out
> of the inactive-account cleanup worker's reach.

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
> can't be deleted while any `lawyer_practice_areas` row still references it.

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
- CHECK: role IN ('paralegal', 'tech')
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
- CHECK: invited_role IN ('paralegal', 'tech')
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

> Note: `notif_type` deliberately carries **no** CHECK constraint. Notification writes happen
> inside the transaction of the thing being notified about, so a rejected value would roll back
> the whole booking or approval it was attached to. The vocabulary is owned by the application
> instead: `probono_approved`, `probono_rejected`, `payment_verified`, `manual_verified`,
> `manual_rejected`, `reschedule_requested`, `reschedule_accepted`, `reschedule_declined`,
> `booking_cancelled`, `refund_pending`, `booking_created`, `onchain_success`, `refund_settled`.
> The dedupe index is what makes repeated delivery attempts idempotent.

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
- CHECK: reporter_role IN ('client','lawyer','paralegal','tech','host')
- CHECK: severity IN ('critical','grave','serious','normal','minor','wishlist')
- CHECK: target_repo IN ('maintainer','host')
- CHECK: github_delivery_status IN ('pending','in_flight','delivered','failed','abandoned','skipped')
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

## **`host_branding`** — singleton: instance-level white-labelling (product name, accent colours,
icon/logo), editable by the Host from the dashboard.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | smallint | NOT NULL | 1 |
| product_name | text | | |
| accent_color | text | | |
| sidebar_color | text | | |
| highlight_color | text | | |
| icon_key | text | | |
| logo_data_url | text | | |
| updated_by_user_id | integer | | |
| updated_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |

- PRIMARY KEY (id)
- CHECK (id = 1) — singleton row
- CHECK: product_name IS NULL OR char_length(product_name) BETWEEN 1 AND 60
- CHECK: accent_color, sidebar_color, highlight_color each IS NULL OR match `^#[0-9a-fA-F]{6}$`
- CHECK: icon_key IS NULL OR char_length(icon_key) BETWEEN 1 AND 40
- FOREIGN KEY (updated_by_user_id) → users(id) ON DELETE SET NULL

> Note: every branding column is nullable on purpose — NULL means "use the built-in default", and
> the seeded row is entirely NULL so an instance renders exactly as it did before anyone branded it.
> The row is seeded with `id = 1` and a deployment schema must keep it.
>
> The hex CHECKs are a second gate, not the only one: the handler validates too, but these values
> are published into CSS custom properties on `:root`, so an unvalidated value is a style-injection
> vector rather than a cosmetic bug. Only three palette tokens are host-controllable — the light and
> dark schemes were contrast-tuned by hand, and opening every token discards that work.
> `icon_key` is one of an allow-listed set of bundled icons, never a path or URL; `logo_data_url` is
> an optional uploaded `data:image/...;base64,...` string (same storage pattern as badges and
> `profile_pic_url`) and takes precedence over `icon_key` when present.
>
> Host-only: the `branding` dashboard tab is Super-Admin/Host-only in the code-defined eligibility
> ceiling, with deliberately no `persona_tab_permissions` row.

## **`host_group_roster_state`** / **`host_org_directory_state`** — singleton bookkeeping for the
Host's two published Nostr directory events: the NIP-51 kind-30000 group roster (which accounts
this Host vouches for) and the kind-30778 maintainer-signed Global Server Directory entry (that
this Host is itself legitimate).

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

- Both: PRIMARY KEY (id); CHECK (id = 1) — singleton row
- Both: FOREIGN KEY (updated_by_user_id) → users(id) ON DELETE SET NULL

> Note: these hold no event *content* — the name, slug and URL that go into the published event
> come from Host configuration. Only what was last published, and when, is stored, so a
> republish can tell whether it would be a no-op.


# Lawyer-specific action tables

## **`matters`** — a case: one client, the lawyer currently handling it, and its lifecycle. This
is the entity that ties a client to the work done for them; documents, referrals and pro-bono
requests all hang off it rather than re-deriving the relationship each their own way.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| client_id | integer | NOT NULL | |
| lawyer_id | integer | NOT NULL | |
| title | text | NOT NULL | |
| description | text | | |
| status | character varying(20) | NOT NULL | 'open' |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| updated_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| closed_at | timestamptz | | |

- PRIMARY KEY (id)
- CHECK: status IN ('open','closed')
- CHECK: closed_at IS NULL OR status = 'closed'
- FOREIGN KEY (client_id) → users(id) ON DELETE CASCADE
- FOREIGN KEY (lawyer_id) → lawyer_profiles(user_id) ON DELETE RESTRICT
- INDEX on (lawyer_id, status) — the lawyer's open caseload
- INDEX on (client_id)

> Note: matters are opened by the system, not by a form. A slot that becomes `booked` for a client
> joins that client's open matter with that lawyer, or opens one (a database trigger, so it holds
> for every writer — the main backend and the paywall both book slots). Approving a pro-bono
> request opens one too. A client can hold several matters with the same lawyer; the trigger
> attaches to the most recent open one.

> Note: `lawyer_id` is the lawyer handling the matter **now**, not a permanent author. When a
> referral is accepted the matter moves to the new lawyer and `referrals` keeps the handover
> history, so the current owner is never ambiguous and the chain of custody isn't lost.
> `ON DELETE RESTRICT` on that FK is deliberate — an account with live matters can't be erased
> out from under a client.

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
| attorney_confirmed | boolean | NOT NULL | false |
| reserved_until | timestamptz | | |
| matter_id | bigint | | |

- PRIMARY KEY (id)
- CHECK: status IN ('booked','unavailable','cancelled','pending')
- CHECK: end_time > start_time
- UNIQUE INDEX `ux_lawyer_slot_active` — one active slot per lawyer/time
- FOREIGN KEY (matter_id) → matters(id) ON DELETE SET NULL

> Note: `matter_id` is nullable on purpose — an unavailability block never has one, and neither
> does a slot that is not yet `booked`. It is set automatically when the slot becomes `booked`
> for a client (trigger `trg_booking_attach_matter`), which attaches it to that client's open
> matter with the lawyer or opens one.

> Note: payment-rail settlement fields live in `slot_payments` below, not here — they are
> mutually exclusive per row (only one or two are ever non-NULL, depending on which payment rail
> was used), so keeping them here would add a nullable column for every rail and mix
> payment-settlement concerns into a table whose job is booking/scheduling.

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
- UNIQUE INDEX `ux_slot_payments_invoice_id` ON (invoice_id) WHERE invoice_id IS NOT NULL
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
matter" button. Models a referral as (referring lawyer, referred-to lawyer, the `matters` row
being handed over, note). The matter is a real case entity; an earlier version used one of the
referring lawyer's bookings as a stand-in because no case entity existed yet.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| referring_lawyer_id | integer | NOT NULL | |
| referred_to_lawyer_id | integer | NOT NULL | |
| matter_id | bigint | NOT NULL | |
| note | text | | |
| status | character varying(20) | NOT NULL | 'pending' |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| responded_at | timestamptz | | |

- PRIMARY KEY (id)
- CHECK: status IN ('pending','accepted','declined')
- CHECK: referring_lawyer_id <> referred_to_lawyer_id (no self-referral)
- UNIQUE (matter_id, referred_to_lawyer_id) — the same matter can't be referred to the same
  colleague twice; re-referring to a *different* colleague after a decline stays allowed
- FOREIGN KEY (referring_lawyer_id) → users(id) — RESTRICT (default), not CASCADE, so an
  account with referral history can't be silently erased out from under one
- FOREIGN KEY (referred_to_lawyer_id) → users(id) — RESTRICT (default)
- FOREIGN KEY (matter_id) → matters(id) ON DELETE CASCADE

> Note: a referral hands over a `matters` row, not a booking. Accepting one moves
> `matters.lawyer_id` to the referred-to lawyer; this table is the audit trail of that handover.

## **`probono_requests`** — a pro-bono request directed at a specific lawyer, with up to two
supporting documents. That lawyer approves or rejects it.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| client_id | integer | NOT NULL | |
| lawyer_id | integer | NOT NULL | |
| matter_id | bigint | | |
| document1 | text | | |
| document2 | text | | |
| status | character varying(20) | NOT NULL | 'pending' |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| updated_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |

- PRIMARY KEY (id)
- CHECK: status IN ('pending','approved','rejected')
- CHECK: matter_id IS NULL OR status = 'approved'
- FOREIGN KEY (client_id) → users(id) ON DELETE CASCADE
- FOREIGN KEY (lawyer_id) → lawyer_profiles(user_id) ON DELETE CASCADE
- FOREIGN KEY (matter_id) → matters(id) ON DELETE SET NULL

> Note: the request precedes the case, so `matter_id` is nullable and only set once the lawyer
> approves and a `matters` row opens — that's what the CHECK enforces. `client_id` is who asked;
> `lawyer_id` is who was asked and whose decision it is.

## **`case_documents`** — per-lawyer case/document records. `docs` holds the Quill HTML loaded
into the shared Y.js editor by the in-session document picker.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | integer | NOT NULL | |
| ticket_number | integer | | |
| name | text | | |
| description | text | | |
| docs | text | | |
| image | text | | |
| matter_id | bigint | NOT NULL | |
| created_at | timestamptz | | now() |

- PRIMARY KEY (id)
- FOREIGN KEY (matter_id) → matters(id) ON DELETE CASCADE
- INDEX on (matter_id)

> Note: unrelated to `support_tickets`, despite both having been called "tickets" historically —
> that one is bug reports filed to a GitHub outbox, this one is case material.
>
> There is no `lawyer_id` here: the owning lawyer is `matters.lawyer_id`, so storing it again
> would be a transitive dependency that could disagree with the matter after a referral hands it
> over. Scoping a document to its case rather than to a lawyer is also what lets the document
> follow the matter automatically.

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
| form_data | jsonb | | |

- PRIMARY KEY (id)
- CHECK: processing_state IN ('queued','running','completed','failed')
- CHECK: status IN ('pending','approved','rejected')
- FOREIGN KEY (client_id) → users(id) ON DELETE CASCADE
- FOREIGN KEY (lawyer_id) → lawyer_profiles(user_id) ON DELETE CASCADE

> Note: `form_data` holds a filled-out pro-bono request form. Its nullability *is* the
> discriminator between the two kinds of submission — NULL means a plain
> certificate-of-indigency submission, non-NULL means a pro-bono request — so no separate `kind`
> column is needed. The uploaded file reuses `certificate_key` either way.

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
- CHECK: role IN ('host','paralegal', 'tech')
- CHECK: role <> 'host' OR enabled (anti-lockout)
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
| nostr_delivery_status | character varying(20) | NOT NULL | 'pending' |
| nostr_delivery_attempts | integer | NOT NULL | 0 |
| nostr_last_attempt_at | timestamptz | | |
| nostr_next_attempt_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| nostr_last_error | text | | |

- PRIMARY KEY (id)
- CHECK: badge_type IN ('lawyer','paralegal','host')
- CHECK: nostr_delivery_status IN ('pending','in_flight','delivered','failed','abandoned')
- FOREIGN KEY (npub) → users(npub) ON DELETE CASCADE
- UNIQUE INDEX `uq_account_badges_active` ON (npub) WHERE revoked_at IS NULL

> Note: `nip58_award_event_id`/`nip58_badge_coordinate` are additive, best-effort NIP-58
> dual-publish support (kind-8 Badge Award id + the Host's kind-30009 Badge Definition
> coordinate) alongside the authoritative kind-30777 badge — both nullable, set once per lawyer.

> Note: the `nostr_*` columns are a delivery outbox for publishing the badge to relays, the same
> retry-with-backoff pattern `support_tickets` uses for its GitHub outbox — publishing is
> best-effort and must never block badge issuance itself.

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

> **Normalization notes:**
> - The platform's own receiving wallet is **not** a column here. It would be the same value on
>   every row — not functionally dependent on `id`, `lawyer_id`, or anything else in the row — so
>   it lives in the singleton `platform_payment_config` (below), same pattern as
>   `host_github_config`.
> - `lawyer_wallet` and `amount_forwarded_to_lawyer_sats` are kept here even though they're
>   technically transitive/derivable (`lawyer_wallet` via `lawyer_id → lawyer_payment_methods`;
>   `amount_forwarded_to_lawyer_sats` = `total_amount_sats - platform_fee_sats`). This is
>   deliberate: `invoices` is a payment ledger, and a ledger row must freeze what the
>   wallet/amounts *were at the time of that invoice* — if a lawyer changes their wallet or a fee
>   formula changes later, historical invoices must not silently change with them. Same
>   snapshot-over-live-join reasoning as `refund_requests`.

## **`platform_payment_config`** — singleton: the platform's own receiving wallet for the
Lightning fee split. Kept out of `invoices` because it is a constant across every row rather than
a fact about any individual invoice.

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
- UNIQUE (address)
- UNIQUE (btcpay_invoice_id)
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
- pro_bono_codes: FOREIGN KEY (screening_submission_id) → screening_submissions(id) ON DELETE SET NULL
- pro_bono_monthly_usage: PRIMARY KEY (id); FOREIGN KEY (lawyer_id) → lawyer_profiles(user_id) ON DELETE CASCADE
- pro_bono_monthly_usage: FOREIGN KEY (code_id) → pro_bono_codes(id) ON DELETE CASCADE
- pro_bono_monthly_usage: FOREIGN KEY (user_id) → users(id) ON DELETE CASCADE

# Chat & collaboration

## **`conversations`** — 1:1 pairing for the in-room session chat.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| user_a_id | integer | NOT NULL | |
| user_b_id | integer | NOT NULL | |
| created_at | timestamptz | NOT NULL | now() |
| last_message_at | timestamptz | | |

- PRIMARY KEY (id)
- UNIQUE (user_a_id, user_b_id)
- CHECK: user_a_id < user_b_id
- FOREIGN KEY (user_a_id) → users(id) ON DELETE CASCADE
- FOREIGN KEY (user_b_id) → users(id) ON DELETE CASCADE

> Note: the `user_a_id < user_b_id` CHECK paired with the UNIQUE constraint is what makes a pair
> canonical — it prevents the same two people holding two conversations with the operands
> swapped.

## **`chat_messages`** — encrypted-at-rest in-room session chat (AES-256-GCM).

The server holds the key and can decrypt these for compliance/audit export, so this is **not**
end-to-end encrypted. The separate end-to-end MLS chat has no tables in this schema at all — its
state lives client-side and its ciphertext travels over Nostr relays, never through the database.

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
- FOREIGN KEY (conversation_id) → conversations(id) ON DELETE CASCADE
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
- UNIQUE (sha256) — content-addressed, so the same bytes are stored once
- FOREIGN KEY (uploader_user_id) → users(id) ON DELETE CASCADE
- FOREIGN KEY (conversation_id) → conversations(id) ON DELETE SET NULL

## **`rooms`** — video/document session rooms. One room per lawyer.

| Column | Type | Nullable | Default |
|---|---|---|---|
| room_id | integer | NOT NULL | |
| room_name | character varying(255) | NOT NULL | |
| user_count | integer | NOT NULL | |
| active | boolean | NOT NULL | false |
| session_epoch | integer | NOT NULL | 1 |

- PRIMARY KEY (room_id)
- FOREIGN KEY (room_id) → users(id) ON DELETE CASCADE

> Note: `room_id` **is** the owning lawyer's `users.id` — that shared key is why the primary key
> doubles as a foreign key, and it's what enforces one room per lawyer. `session_epoch` is
> bumped to invalidate the previous session's admissions and Y.js document scope when a room is
> reused for a new consultation.

## **`room_admissions`** — time-boxed admission of a participant to a room.

| Column | Type | Nullable | Default |
|---|---|---|---|
| room_id | integer | NOT NULL | |
| user_id | integer | NOT NULL | |
| admitted_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| expires_at | timestamptz | NOT NULL | |

- PRIMARY KEY (room_id, user_id)
- FOREIGN KEY (room_id) → rooms(room_id) ON DELETE CASCADE
- FOREIGN KEY (user_id) → users(id) ON DELETE CASCADE

## **`session_documents`** — index of binary files uploaded in a consultation's Documents tab.

| Column | Type | Nullable | Default |
|---|---|---|---|
| id | bigint | NOT NULL | |
| room_id | integer | NOT NULL | |
| session_epoch | integer | NOT NULL | |
| uploader_user_id | integer | NOT NULL | |
| file_key | text | NOT NULL | |
| filename | text | NOT NULL | |
| mime_type | text | NOT NULL | |
| size_bytes | bigint | NOT NULL | |
| created_at | timestamptz | NOT NULL | CURRENT_TIMESTAMP |
| deleted_at | timestamptz | | |

- PRIMARY KEY (id)
- UNIQUE (file_key)
- CHECK: size_bytes > 0 AND size_bytes <= 52428800 (50 MiB)
- FOREIGN KEY (room_id) → rooms(room_id) ON DELETE CASCADE
- FOREIGN KEY (uploader_user_id) → users(id) — RESTRICT (default)
- INDEX on (room_id, session_epoch, created_at) WHERE deleted_at IS NULL — the panel's query
- INDEX on (created_at) WHERE deleted_at IS NULL — the retention sweep
- INDEX on (deleted_at) WHERE deleted_at IS NOT NULL — the retention sweep's erase pass

> Note: this indexes the bytes, which outlive their list. The Yjs server keeps no copy of an
> upload, so a key held only in the CRDT would die with the process and leave objects that nothing
> can authorize or erase. Text uploads are unaffected — they stay in Yjs, editable and exportable.
>
> `room_id` is the owning lawyer's `users.id` (one room per lawyer), which is also the access rule:
> only that lawyer may fetch the bytes. `session_epoch` is deliberately **not** a foreign key — a
> row must outlive the `rooms.session_epoch` bump that ends its session. `deleted_at` is a soft
> delete, not a hard one, because the sweeper needs the key to erase the object.
> `uploader_user_id` is RESTRICT, so an account that has uploaded files cannot be deleted without
> first handling them (`api/user_deletion.rs`).
