-- Session isolation: give each room a monotonically increasing session epoch.
--
-- A room is the lawyer's persistent address; a *session* is one instance within it. Every
-- Yjs document name is currently the bare room id, so all three providers — the shared
-- Quill editor, room chat, and session documents — reuse the same CRDT doc for every
-- consultation that room ever hosts. Nothing evicts them, so one client's drafted
-- document and chat history are still there for the next client the lawyer sees.
--
-- Authenticating the sockets (054) fixed *who* may open a doc. It did not make the doc
-- per-session, so this leak survives it: both clients are legitimately authorised, just
-- not to each other's work.
--
-- Doc names become `${room}-${epoch}`, so bumping the epoch hands the next session a
-- clean namespace. The bump belongs in `end_session_for_room()` — the shared chokepoint
-- both the explicit "End Session" action and the absent-host sweep call — not in the
-- EndSession handler, which would miss the sweep and hand an expired session's successor
-- a dirty doc.
--
-- Deliberately NOT bumped when the host merely leaves: "Leave Call" is temporary by
-- design (see host_absence_grace), and a lawyer who steps out and returns should find
-- their document intact. Only an explicit End Session, or the grace window expiring,
-- starts a new session.
--
-- DEFAULT 1 rather than 0 so an existing room's first post-migration session is
-- distinguishable from "never had one".
--
-- Idempotent: safe to run on an existing auto_db.

ALTER TABLE public.rooms
    ADD COLUMN IF NOT EXISTS session_epoch INTEGER NOT NULL DEFAULT 1;
