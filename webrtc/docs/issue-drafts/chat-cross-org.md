Open web chat to other MoreInLaw organizations and to the phone app, under the same pair rule

## 💡 Story

The MoreInLaw phone app is an open messenger: anyone who has your npub can message you. The web
app only chats between accounts on its own instance. Phase A (2026-11-04) set the rule the web
follows: **lawyer↔lawyer and lawyer↔client, never client↔client**, enforced by
`chat_pair_allowed` in `src-rust/src/components/authentication/chat_auth.rs`. It also made a chat
started from the phone appear on the web when both people have accounts here
(`src/components/Chat/conversationAdoption.ts`).

This draft is Phase B: let lawyers and clients from **other organizations** chat with our users,
under the same rule.

## Decisions already made (2026-11-04)

- **Who counts as a client outside our organization:** anyone without a verified lawyer badge.
  Clients get no public badge and are on no published roster, so there is nothing else to check.
  Our lawyers can then be messaged by anyone; our clients only by verified lawyers.
- **How an outside lawyer is proved:** the maintainer chain the phone app already trusts. A
  maintainer-signed kind-30778 directory entry names an organization's Host operator key; that
  Host signs a kind-30777 badge with `p` = the lawyer's pubkey
  (`src-rust/src/components/services/nostr_org_directory.rs`, top comment). The web only
  publishes badges today; the verifier is new work.
- **Where an outside conversation is listed:** a server record, so it appears on every device and
  works with unread counts and attachments. That needs a migration, because `conversations`
  today requires both people in `users`. Follow CLAUDE.md's migration rules (numbering table,
  `dump.sql` mirror, `db-design.md`).

## Open questions

- Should `resolve_chat_peer` verify the badge chain itself, or read a synced table of outside
  lawyers? The server already syncs federation data on a 24 h worker (`org_federation.rs`).
- How long is a verified answer trusted before re-checking, and what happens to a chat when a
  lawyer's badge is revoked?
- The Invoice, Contract and Refund buttons on the lawyer's Chat tab: hide for outside lawyers the
  same way as for our own.

## Mobile-side work (not in this repo)

- The phone shows the web's delivery receipts (an empty message tagged `ack-of`) as empty
  bubbles. It should hide them, as the web does.
- The web drops a refused message silently, by design, so it can't tell the sender why. The
  phone should check the pair rule **before** sending. It already trusts the 30778 directory and
  30777 badges, so it knows whether each side is a verified lawyer. Block client→client with a
  message such as "You can only message lawyers."
