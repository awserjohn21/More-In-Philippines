# Documents Tab — Frontend Design (Stage 6 Phase 4)

**Status**: Design only, no code written. Scoped from `Conference-Room-Context.md` (design brief received 2026-08-04) and this session's discussion (2026-08-11).

**Source material caveat**: this doc is grounded in the brief's full text (state model, copy rules, mobile spec, paste-ready prompt) and the plan's own audit of the current codebase. The two reference screenshots mentioned in the plan (gallery with panel open, gallery collapsed to the 30px `PANEL` rail) were viewed in an earlier conversation but are not available as files in this environment — this design has not been visually cross-checked against them.

**Backend sequencing is explicitly out of scope here** — this covers frontend shape only. The Yjs/session-isolation work this depends on (per-document subdocuments, session-epoch scoping) is written up separately in `session-isolation-fix.md` and is not sequenced against this doc.

## What the brief actually specifies

### The governing rule (brief §5)

> The room does not store files. The Documents tab is not a data room, upload target, or case-file browser. Nothing pre-exists in it, and there is no upload control.

- Only documents **created during the session**, via an in-room compose sheet (title + body).
- Each can be **Presented**, **Edited**, and **Downloaded**. Never "Upload", "Files", "Library", or "Case documents" in copy.
- Empty state: a single "Create a document" action + one line explaining session scope.
- List is scoped to the session — documents leave with the session when it ends.

### Decisions already made (this session, 2026-08-11)

- **Case-file pull creates a new document.** Pulling a case file from the existing `AdminSidebar` library adds it as a new entry in `sessionDocs`, additive — it does not clobber a single shared editor the way today's `QuillEditor` does. This reconciles the brief's "no case-file browser" rule (which the user already decided to treat as non-binding, plan §2026-08-07) with the new multi-document model: the pulled file becomes a session document like any other, just pre-populated instead of started from the compose sheet.
- **Backend representation**: one Y.Doc per document (subdocuments) — noted here for forward reference, not detailed further since backend sequencing is out of scope for this doc.

### State model (brief §6, adapted)

```
sessionDocs   Document[]     documents created (or pulled) in this session
doc           Document | null   currently presented document, or none
docPage       number         current page of the presented document
compose       null | 'new' | Document   compose sheet closed | creating | editing
```

`sharing = screen != null || doc != null` — screen share and document presentation are independent and can coexist (side by side on desktop, switcher chip on mobile per §7 of the brief).

### Actions and copy

| Action | Copy | Behavior |
|---|---|---|
| Create | "Create a document" | Opens compose sheet in 'new' mode |
| Edit | "Edit" | Opens compose sheet pre-filled, in edit mode |
| Present | "Present" | Sets `doc` to this document, opens page-through view on the stage |
| Download | "Download" | Real file download (anchor `download` attribute) — the *only* export path |

Never: Upload, Files, Library, Case documents (brief is explicit these words must not appear in UI copy).

## Gap: no unified side panel exists today

The brief's format section (§3) assumes **one side panel with three tabs** — Chat / People / Documents — collapsible to a 30px `PANEL` rail. The actual current build has three separate, independent mechanisms instead:

| Brief's model | Current code |
|---|---|
| Chat tab | `ChatSidebar` (`Chat/Chat.tsx`) — its own independently-toggled drawer, not a tab |
| People tab | Inline participant roster in `VideoConference.tsx` (phase 2d, `ac075f3`) — not a separate panel at all |
| Documents tab | `AdminSidebar` (`Admin/Sidebar/Sidebar.tsx`) — lawyer-only case-document *library*, a different feature than the brief's session-only Documents tab, migrated to MUI `Drawer` in phase 2 (`5bde2ab`) |

**This is a real reconciliation decision, not just "add a Documents tab"**:

- **Option A — build the brief's unified tabbed panel now.** Consolidate Chat, the roster, and the new session-Documents tab under one `Tabs`/panel component with a collapse rail, matching the brief exactly. Larger change: `ChatSidebar` and the roster would need to be pulled out of their current standalone positions and re-hosted inside the new panel shell.
- **Option B — add Documents as a fourth independent toggle, matching today's actual pattern.** Keep `ChatSidebar` and the inline roster exactly as they are; add a new standalone `DocumentsSidebar` alongside them, toggled the same way `ChatSidebar` is today. Deviates from the brief's single-panel layout, but is a much smaller, lower-risk change consistent with how this codebase already works.
- **Option C — unify only Chat + Documents** (both are genuinely tab-shaped: threads/lists with a header), leave People as the existing inline roster since it already works well and isn't fighting its current UI.

**Not decided in this session — flagging for the next design conversation before building anything.**

## Proposed component shape (regardless of panel option chosen)

- **`DocumentsTab`** (or `DocumentsSidebar` under Option B) — renders `sessionDocs`, empty state when the list is empty, per-item Present/Edit/Download row.
- **`ComposeSheet`** — dialog with title + body fields. Brief specifies serif type (Cormorant Garamond) on a **light parchment sheet inside the dark room** — an intentional two-tone element, not a theming inconsistency; matches the room's existing pattern of the pre-join stub (`JoinSessionPreview.tsx`) also deliberately not inheriting the room's dark palette for specific fixed elements.
- **`PresentedDocumentOverlay`** — page-through surface with prev/next controls, rendered on the stage. Needs to coexist with the existing `spotlightPeerId`/screen-share render path (`VideoConference.tsx`) per the brief's `sharing = screen != null || doc != null` rule — screen and document each independently drive presentation state, and can render side-by-side on desktop (each taking half the stage) per brief §3/§4.
- **Stop-presenting confirm**: brief §4 wants the existing stop-share confirm popover (built this session, §25) extended to name what's stopping — "screen", "document", or "both" — rather than a single generic message. This is a copy/logic change to `confirmStopScreenShare`, not a new component, once document presentation exists to stop.

## Mobile (brief §7, ≤640px)

- Compose sheet becomes full-screen, title field pinned, body scrolls, Present/Save/Download as a sticky footer row.
- No side-by-side screen+document — a switcher chip ("Screen · Document") replaces it.
- Download must be a real anchor download so mobile browsers hand off to the OS (same requirement as desktop, called out again specifically for mobile).
- Region capture (desktop-only feature, unrelated to documents but sharing the same Share-button menu) is hidden on mobile.

## Open questions carried from the brief (§9), still unresolved

- Do session documents need to reach the case file at all after the call, or is participant download the only path? — **Already decided 2026-08-04: participant download is the only path, documents never reach the case file.** (Brief's own open question, resolved in the plan; kept here for completeness since the brief file itself still lists it as open.)
- Should download be host-gated, or available to every participant? — **Already decided: every participant, clients included.**
- Does recording produce a transcript in this screen? — Still open; recording itself is out of scope for Stage 6 per an earlier decision (progress log §25), so likely moot for now.
- Is the region-capture picker worth keeping on desktop? — Still open, deferred ("keep for now, decide later" per plan §2026-08-04 decisions).

## Not addressed in this doc

- Backend Yjs subdocument implementation, session-epoch scoping, and how they interact with the Chat→MLS migration sequencing — see `session-isolation-fix.md` and plan §12.
- Visual verification against the two reference screenshots — not available in this environment.
- Which panel option (A/B/C above) to build — needs a decision before any component work starts.
