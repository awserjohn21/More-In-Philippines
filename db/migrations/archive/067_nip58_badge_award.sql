-- Adds storage for the additive NIP-58 dual-publish (webrtc/src-rust/src/
-- components/services/nostr_badge.rs). Kind 30777 stays authoritative and
-- unchanged; these columns link the account_badges row to the new NIP-58
-- kind-8 Badge Award and the Host's kind-30009 Badge Definition coordinate,
-- so the frontend can build its own kind-30008 acceptance event without a
-- relay round-trip. See webrtc/docs/badges/nip58-migration-feasibility.md.
--
-- nip58_award_event_id: the kind-8 event id. Set once per lawyer, ever --
-- kind 8 is not addressable/replaceable, so there is no "latest" to
-- overwrite; this column also doubles as the "already awarded, don't
-- resend" guard.
--
-- nip58_badge_coordinate: "30009:<host_pubkey_hex>:verified-lawyer" -- the
-- NIP-01 addressable-event coordinate string for the Host's badge
-- definition, reused verbatim as the frontend's kind-30008 `a` tag.
--
-- Both nullable: NIP-58 publishing is best-effort and skips cleanly when
-- HOST_BADGE_NAME/DESCRIPTION/IMAGE_URL are unset, same as the existing
-- HOST_OPERATOR_NSEC/HOST_BADGE_RELAYS behavior for kind 30777.
--
-- Idempotent: safe to run on an existing auto_db.

ALTER TABLE public.account_badges
    ADD COLUMN IF NOT EXISTS nip58_award_event_id VARCHAR(64),
    ADD COLUMN IF NOT EXISTS nip58_badge_coordinate VARCHAR(128);
