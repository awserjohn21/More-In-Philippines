# Conference Room — Visual Alignment Against Reference Screenshots

**Status**: Design/audit only, no code written. Grounded in 7 reference screenshots received 2026-08-11 (gallery view, People tab, Docs tab, compose sheet, presenting a document, screen+document side-by-side ×2) plus the full `Conference-Room-Context.md` brief. This supersedes the "not visually cross-checked" caveat in `documents-tab-frontend-design.md` — the images are now in hand.

This is a **much larger gap than the Documents tab alone**. The screenshots show the room's whole layout model differs from the current build, not just a missing tab. Read this before starting any implementation work — it resolves one open question from the earlier design doc and raises a new one that needs a decision before touching chat.

## Resolved: the panel-reconciliation question

`documents-tab-frontend-design.md` left three options open for reconciling the brief's single tabbed side panel against the current build's three separate mechanisms (`ChatSidebar`, inline roster, `AdminSidebar`). **The screenshots settle this — Option A.** Every reference image shows one panel with `CHAT` / `PEOPLE 5` / `DOCS` as tabs sharing one header and one close (×) control. There is no independent chat drawer or separate document drawer in the reference design at all.

## ⚠️ New finding, needs a decision before any chat work: "END-TO-END ENCRYPTED" badge

The Chat tab screenshot shows a centered pill reading "END-TO-END ENCRYPTED" above the thread. **This does not describe the current app truthfully in either chat system**:
- Room chat today is a plain Yjs `Y.Array` over `y-websocket` — no encryption beyond transport (WSS).
- The separate lawyer/client chat (`useChat`/MLS stack) is AES-256-GCM **at rest**, with the server holding the key — CLAUDE.md is explicit: "This is NOT end-to-end — the platform can read chat (for compliance/audit export)."

Copying this badge literally would be a false security claim shown to users in a legal-consultation context, not a cosmetic detail. **Do not implement this badge as-is.** Real options: drop it entirely (the header's existing "Privileged & confidential" status already covers the honest claim), reword it to something accurate, or treat actual end-to-end encryption as a real requirement and scope it against the already-planned Chat→MLS migration (MLS group encryption would make the claim true, unlike either system today). **Needs a decision, not an implementation guess.**

## Gap-by-gap comparison

### 1. Header

**Reference**: scales icon + "main-dev LAW" wordmark, "Room {id}" chip, session title (serif, e.g. "Seed-round SAFE review") + subtitle ("Consultation · {client name}"), right-aligned "● Privileged & confidential" status, timer, and a layout-toggle icon button.

**Current** (`SessionPage.tsx:451-481`): generic "Session" label, `Room {room}` chip, timer chip, "You: {username}" text. No branding, no real session title/subtitle, no "Privileged & confidential" status text (the concept exists as a design token/decision but isn't rendered here), layout toggle currently lives in `VideoConference.tsx`'s control bar, not the header.

**Gap size**: moderate — mostly new header content, not a structural change. Session title/subtitle would need real data (booking reason/lawyer-client names) plumbed in, not hardcoded.

### 2. Video tiles

**Reference**: every tile (gallery view included) has a pin icon top-right, always visible; name plate shows an inline mic-state icon + name + a "HOST" chip for the host. Active-speaker tile gets a full-tile colored border.

**Current**: the full-tile speaking border **already matches** (`RemoteGridTile`, `VideoConference.tsx:159-165` — a `2.5px solid success.main` border toggled by opacity, confirmed already built, no change needed). Two real gaps: (a) pin button only appears in speaker-mode's focused tile and the roster list — not on gallery-view `RemoteGridTile`s; (b) `NameBar` shows only the display name — no inline mic-mute icon, no "HOST" chip on the tile itself (that information currently only lives in the separate roster list at the bottom of the panel).

### 3. Side panel structure

**Reference**: one panel, three tabs (Chat/People/Docs), shared header, collapsible.

**Current**: ✅ **closed 2026-08-11.** All three mechanisms now render inside one `RoomPanel` — chat (§29), the participant roster (§29), and the lawyer's case-document picker, which was the last holdout in the header until §30 rerouted it into the Docs tab. No panel-like surface remains outside the shell.

### 4. Chat tab content

**Reference**: sender name + timestamp per message, own messages right-aligned in a framed/accented box, others plain left-aligned text, encryption-claim pill (see finding above), composer with send button.

**Current** (`Chat.tsx:155-157`): legacy `className="chat-message sent/received"` — plain-CSS class-driven, not MUI-styled. This was already flagged and deliberately deferred during phase 3 colour work ("`Chat.css` bridge — not built... `ChatSidebar` stays visually light inside the now-dark room until [the MLS] migration"). Restyling this now would be throwaway work if the Chat→MLS migration lands soon after — same tension already recorded in `session-isolation-fix.md`'s sequencing note.

### 5. People tab content

**Reference**: role/title text per person (e.g. "Managing Partner · Host", "Client CFO", "Paralegal"), mic/camera state icons per row, "+ Invite by secure link" action.

**Current**: the inline roster (bottom of `VideoConference.tsx`) shows name + speaking/pin state, but no role/title text — that data (e.g. "Managing Partner", "Client CFO") isn't part of today's participant model at all, which only tracks `role` as `admin`/`client` at the connection level, not a per-person display title. Would need new data, not just new UI. "Invite by secure link" has no backend equivalent today.

### 6. Docs tab, compose sheet, presenting layout

Already covered in detail in `documents-tab-frontend-design.md` — the screenshots confirm and sharpen that doc rather than changing its conclusions, with two additions:
- The Docs-tab screenshot shows the **old, rule-violating** state (5 seeded "Case documents" with Share buttons) — this is the exact violation the brief's own "Delta against current build" section says must be removed, not a target to copy. The compose-sheet screenshot's "Save to case" button is the same kind of violation (brief says this wording must become a session-scoped confirmation instead). Useful for seeing the *before* state and the interaction shape, but the empty-state/copy rules from the brief's text, not this screenshot's literal buttons, are the actual target.
- The compose sheet is a **wide right-side slide-over dimming the tiles behind it** ("you can keep sharing while you type" — video keeps running underneath), not a modal dialog that blocks the call. Confirms the brief's "you can keep sharing while you type" behavior concretely.
- Presenting a document collapses participant tiles to a **narrow vertical stack** on the right (between the presented content and the side panel), not the brief text's "172px horizontal filmstrip" — the screenshots and the brief's prose disagree here; **trust the screenshots**, they're the actual shipped reference, not the condensed paste-ready prompt.

### 7. Toast

Reference: bottom-center pill, sage left accent bar. Already architecturally satisfied via `showAlert` (confirmed in phase 5 audit, progress log §25) — worth a visual check against `AlertContext.tsx`'s actual `Snackbar` styling once the rest of this lands, but not a structural gap.

## Suggested sequencing (not decided — for the next conversation)

Roughly ascending risk/size:
1. **✅ Header content** — done 2026-08-11 (progress log §28). Balance icon + "main-dev LAW" wordmark (reused from `AppTopBar.tsx`), "Privileged & confidential" status. Session title/subtitle **not added** — no real data source without new plumbing; fabricating placeholder text would violate the standing "no fabricated data" rule.
2. **✅ Tile pin-button + HOST-badge parity** — done 2026-08-11. Pin button now on every gallery-view tile (`RemoteGridTile` and the local tile), not just speaker mode + roster. HOST badge added to the local tile only when `role === "admin"` — **not** added to remote tiles, since host identity isn't reliably broadcast to every peer for every join order today (only `host-joined` on a rejoin carries it); a correct remote-tile HOST badge needs a backend broadcast change, out of scope for this frontend-only pass. Inline mic-mute icon was already present on the local tile before this session; not extended to remote tiles for the same reason (no remote mute-state signal exists today).
3. **✅ Unified Chat/People/Docs panel shell** — done 2026-08-11 (progress log §29). New `RoomPanel.tsx` (tabbed shell) + `ParticipantRoster.tsx` (People tab) + `participantVisuals.ts` (shared avatar helpers). `VideoConference.tsx` mirrors roster state out via a new `onRosterChange` callback rather than rendering its own always-visible on-stage roster (removed), and gained People/Chat control-bar buttons. `Chat.tsx` lost its own floating toggle + sidebar chrome — it now renders only the thread and composer, with the panel owning visibility. **Scope bound deliberately**: the panel still uses the existing `.chat-sidebar` fixed-overlay positioning from `Chat.css` rather than becoming an inline flex column, because the admin knock-panel and the shell's padding both key off `session-shell--chat-open`; converting the positioning mechanism is a separate migration. Chat's internals were left visually as-is (raw CSS bubbles) per the sequencing — restyle is step 5.
4. **People-tab role/title data** — needs a data-model decision (where does "Managing Partner" come from?) before UI. Not started.
5. **Chat visual restyle** — deliberately last / possibly skipped, given the known tension with the Chat→MLS migration timeline, and blocked on the encryption-badge decision above regardless. Not started.
6. **Docs tab, compose sheet, presenting layout** — as scoped in `documents-tab-frontend-design.md`, sequenced after the panel shell (3) exists to hold it. **Mostly done 2026-08-11**: the lawyer's case-document picker was rerouted out of the header into the Docs tab (§30), and the session-document model — create/edit/download, empty state, compose sheet on parchment, presented-document surface — was built on a Yjs array so the list genuinely syncs (§33). **Remaining**: "Present" is viewer-local (the presence socket carries no document signal yet, so it swaps your own stage rather than the room's), plus page-through prev/next and desktop side-by-side screen+document.

Verified (steps 1–3): `tsc -b` 16 (exact baseline, zero in any touched file), eslint 6 errors/4 warnings (exact pre-existing baseline, none new), jest 206/211 (same 5 known failures), `vite build` clean. **Not visually verified** — no browser in this environment. Step 3 in particular changed live-call UI structure (roster moved, new buttons, chat re-hosted) and genuinely needs a click-through in a real two-participant session before being trusted.
