import { MlsChatSocket } from "./mlsChatSocket";
import type { ChatSocketHandlers, ChatMessage } from "./chatSocket";
import { idCompare } from "./chatMessageOrder";
import { getRoomChatHistory, appendRoomChatMessage, resolveRoomChatOwnerKey } from "./roomChatCache";
import { convertToHex } from "./NostrUtilsGlobal";
import { forgetChatLine } from "./chatDiagnostics";

/**
 * roomMlsManager — pairwise MLS fan-out for video-room chat (AD-100-ish room
 * chat migration). A room holds up to 5 participants, so each person opens at
 * most 4 private MLS lines (one per other current participant), reusing the
 * exact same `MlsChatSocket` the 1:1 client↔lawyer chat already uses — this
 * module only adds "which lines exist right now" and "how do N lines' worth
 * of messages become one displayed conversation" on top of it.
 *
 * Lines are keyed by the other participant's npub (not their ephemeral PeerJS
 * peerId), so a reconnect for the same person reuses the existing line
 * instead of opening a redundant one.
 */

const log = (...args: unknown[]) => console.debug("[room-chat]", ...args);

const short = (npub: string) => (npub.length > 14 ? `${npub.slice(0, 12)}…` : npub);

/** 5-participant room cap (SessionPage.tsx) → at most 4 *other* participants.
 * Exported so the UI can clamp its "how many lines should be up?" expectation
 * to what this manager will actually open — a roster bigger than the cap must
 * not make that target unreachable by construction. */
export const MAX_LINES = 4;

/** How long one own utterance is remembered for cross-line echo dedup, keyed
 * by `echoKey` (created_at + body), not body alone.
 *
 * Must exceed `MlsChatSocket`'s handshake timeout (60s): a line still
 * handshaking queues the send and flushes it on ready, so its echo can arrive
 * long after the others. Because `MlsChatSocket.send` captures `sentAtSecs`
 * at send time and threads it into the event's `created_at`, every fan-out
 * copy of one utterance carries an identical key however late it lands —
 * which is what makes a window this wide safe, and what a body-only key could
 * never express without also swallowing a deliberate repeat. */
const OWN_ECHO_DEDUP_WINDOW_MS = 120_000;

/** Identifies one utterance across all the lines it fanned out to. */
const echoKey = (m: { created_at: string; body: string }) => `${m.created_at}|${m.body}`;

export type LineStatus = "connecting" | "open" | "failed";

/** The only `onError` codes that actually stop a line for good — all three are
 * constructor aborts in `MlsChatSocket`, after which it never retries. Every
 * other code (`MLS_SETUP_FAILED`, `MLS_HANDSHAKE_TIMEOUT`, …) is raised from
 * inside a loop that carries on trying, so it must not be treated as final. */
const TERMINAL_LINE_ERRORS = new Set(["NIP07_UNSUPPORTED", "INVALID_PEER_NPUB", "INVALID_NSEC"]);

export interface RoomChatMessage extends ChatMessage {
  /** Which pairwise line (the other participant's npub) this message arrived
   * on. Not meaningful for the local user's own optimistic entries. */
  sourceNpub: string;
  /** Whether the local user authored this. Decided from the sender's pubkey,
   * never from its text or the author's display name — see `toRoomMessage`.
   * Optional only because records cached before this field existed restore
   * without it; the UI falls back for those. */
  isOwn?: boolean;
}

export interface RoomMlsManagerHandlers {
  onMessagesChanged: (messages: RoomChatMessage[]) => void;
  /** Per-line status, keyed by peer npub. */
  onStatusChanged: (perLine: Map<string, LineStatus>) => void;
}

interface Line {
  socket: MlsChatSocket;
  status: LineStatus;
  messages: RoomChatMessage[];
  /** The peer's pubkey hex, resolved once when the line opens. Ownership of
   * every message on this line is decided against this — see `toRoomMessage`. */
  peerHex: string;
}

const sortMessages = (list: RoomChatMessage[]): RoomChatMessage[] => {
  const next = [...list];
  next.sort((a, b) => {
    const t = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    return t !== 0 ? t : idCompare(a.id, b.id);
  });
  return next;
};

export class RoomMlsManager {
  private lines = new Map<string, Line>();
  /** Messages from a peer's line that has since closed, kept for display —
   * this device's own view of "what was said" persists across that peer
   * leaving and rejoining, even though the underlying encrypted line itself
   * is a genuinely fresh one each time (see MlsChatSocket's resumeExisting).
   * A rejoining CLIENT still ends up seeing nothing old, simply because
   * their own browser/tab reloaded and started this whole manager from
   * scratch — this archive only matters for whoever's device kept running
   * (typically the room's host) through the other party's leave/rejoin. */
  private archivedMessages = new Map<string, RoomChatMessage[]>();
  private optimistic: RoomChatMessage[] = [];
  /** Own utterances displayed recently, keyed by `echoKey`, so the same
   * utterance arriving on a second/third line isn't shown again as a new
   * message — see OWN_ECHO_DEDUP_WINDOW_MS. */
  private recentOwnEchoes = new Map<string, number>();
  private nextTempId = -1;
  private handlers: RoomMlsManagerHandlers;
  private closed = false;
  /** Set only for the lawyer role (gated by the caller) — when present, every
   * confirmed message is written to local SQLite storage for this room, and
   * prior history for this room is loaded and shown immediately on
   * construction, independent of any line's handshake. */
  private persistRoomId: string | undefined;
  /** The account persisted rows are filed under — see `resolveRoomChatOwnerKey`.
   * Null disables persistence rather than pooling rows under a shared name. */
  private persistOwnerKey: string | null = null;
  /** Our own pubkey hex — the single source of truth for "did I write this?".
   * Resolved synchronously from the stored account key, so unlike the npub in
   * the in-memory auth store it is available before any message can arrive. */
  private ownHex: string | null = null;

  constructor(handlers: RoomMlsManagerHandlers, persistRoomId?: string) {
    this.handlers = handlers;
    this.ownHex = resolveRoomChatOwnerKey();
    if (!this.ownHex) {
      log("own identity unresolved — every message will be shown as incoming");
    }
    this.persistOwnerKey = persistRoomId ? this.ownHex : null;
    this.persistRoomId = this.persistOwnerKey ? persistRoomId : undefined;
    if (persistRoomId && !this.persistOwnerKey) {
      log(`persistence disabled for room ${persistRoomId} — no account key to file history under`);
    }
    if (this.persistRoomId && this.persistOwnerKey) {
      log(`lawyer session — loading persisted history for room ${this.persistRoomId}`);
      getRoomChatHistory(this.persistOwnerKey, this.persistRoomId).then((history) => {
        if (this.closed || history.length === 0) {
          return;
        }
        log(`restored ${history.length} persisted message(s) into UI before any line opened`);
        // Seeded as a synthetic "restored" bucket alongside archivedMessages
        // (both are folded into emitMessages() the same way) so it renders
        // immediately, before any line opens or the MLS handshake completes.
        this.archivedMessages.set("__restored__", sortMessages(history));
        this.emitMessages();
      });
    }
  }

  /** Best-effort local persistence for this room's confirmed messages. No-op
   * unless this manager was constructed for the lawyer role. */
  private persistIfEnabled(message: RoomChatMessage): void {
    if (this.persistRoomId && this.persistOwnerKey) {
      void appendRoomChatMessage(this.persistOwnerKey, this.persistRoomId, message);
    }
  }

  /** Opens a private line to `peerNpub` if one isn't already open. No-op past the 4-line cap. */
  openLine(peerNpub: string): void {
    if (this.closed || this.lines.has(peerNpub)) {
      return;
    }
    if (this.lines.size >= MAX_LINES) {
      log(`refusing to open line for ${short(peerNpub)} — already at ${MAX_LINES}/${MAX_LINES} lines`);
      return;
    }
    // Ownership of every message on this line is decided against the peer's
    // pubkey, so a line whose peer can't be resolved has no way to tell our
    // own echo from theirs. Refuse it rather than open one that would
    // mis-attribute — `MlsChatSocket` rejects the same input anyway, so this
    // only makes the failure immediate and explicit.
    const peerHex = convertToHex(peerNpub);
    if (!peerHex) {
      log(`refusing to open line for ${short(peerNpub)} — not a valid npub`);
      return;
    }
    log(`line opening for ${short(peerNpub)} (${this.lines.size + 1}/${MAX_LINES} lines)`);

    const line: Line = { socket: null as unknown as MlsChatSocket, status: "connecting", messages: [], peerHex };
    const socketHandlers: ChatSocketHandlers = {
      onOpen: () => {
        line.status = "open";
        log(`line open: ${short(peerNpub)}`);
        this.emitStatus();
      },
      onClose: () => {
        // Deliberate closes go through closeLine(), which already removes the
        // line — this only fires for a socket-initiated close, logged for
        // visibility but not otherwise acted on (MlsChatSocket has no
        // reconnect state of its own to recover).
        log(`line closed unexpectedly: ${short(peerNpub)}`);
      },
      onHistory: (history) => {
        // Routed through mergeMessage rather than assigned wholesale: this is
        // dead under `resumeExisting: false` (below), but a wholesale assign
        // would resurrect already-deduped echoes if that flag ever flips.
        history.forEach((m) => this.mergeMessage(line, peerNpub, this.toRoomMessage(line, peerNpub, m)));
      },
      onMessage: (m) => {
        this.mergeMessage(line, peerNpub, this.toRoomMessage(line, peerNpub, m));
      },
      onError: (code) => {
        log(`line error (${short(peerNpub)}): ${code}`);
        // MlsChatSocket's onError is mostly a SOFT signal -- its own docs call
        // it "a soft timeout signal, not a stop condition", and the handshake
        // loop keeps retrying (and often succeeds) afterwards. Only the
        // constructor's abort codes actually stop the socket for good.
        //
        // Treating every code as terminal marked genuinely working lines
        // "failed": the line then never returned to "open", so the header read
        // "Can't reach the other participants" and, with all-peers gating, the
        // composer stayed locked while messages were flowing perfectly well.
        // An already-open line is never downgraded for the same reason.
        if (line.status === "open" || !TERMINAL_LINE_ERRORS.has(code)) {
          return;
        }
        line.status = "failed";
        this.emitStatus();
      },
    };
    // Room lines never resume a prior conversation with this peer and never
    // replay its history — every join is a genuinely fresh, empty line, even
    // if this exact pair has talked before in an earlier session.
    line.socket = new MlsChatSocket(peerNpub, socketHandlers, { resumeExisting: false });
    this.lines.set(peerNpub, line);
    this.emitStatus();
  }

  /** Closes the private line to `peerNpub`, if open. No-op otherwise. */
  closeLine(peerNpub: string): void {
    const line = this.lines.get(peerNpub);
    if (!line) {
      return;
    }
    log(`line closed: ${short(peerNpub)} (participant left)`);
    line.socket.close();
    // Drop the diagnostics record too, so if they rejoin the panel times the
    // new handshake rather than showing the old one's elapsed clock.
    forgetChatLine(line.peerHex);
    // Archive rather than discard — this device's own view of the
    // conversation shouldn't lose history just because the other party
    // stepped away. Appends onto any earlier archive from a previous
    // leave/rejoin cycle with this same peer, rather than overwriting it.
    const archived = this.archivedMessages.get(peerNpub) ?? [];
    this.archivedMessages.set(peerNpub, sortMessages([...archived, ...line.messages]));
    this.lines.delete(peerNpub);
    this.emitMessages();
    this.emitStatus();
  }

  /** Closes every open line — call on leaving the room. */
  closeAll(): void {
    for (const peerNpub of [...this.lines.keys()]) {
      this.closeLine(peerNpub);
    }
  }

  /**
   * Sends `text` down every currently open line — the mechanism that turns N
   * pairwise lines into something that reads like group delivery. A line
   * still mid-handshake queues the send internally (MlsChatSocket.send) and
   * flushes once it's ready, so a just-joined line still gets the message.
   */
  sendMessage(text: string): boolean {
    const trimmed = text.trim();
    if (this.closed || !trimmed) {
      return false;
    }

    // No open lines (e.g. still alone in the room) isn't a failure — you
    // should always see your own message locally, the same way the old Yjs
    // chat did. There's simply no one to deliver it to yet, so it's shown
    // immediately as sent rather than left pending forever waiting for an
    // echo that will never arrive.
    const hasLines = this.lines.size > 0;
    const clientId = crypto.randomUUID();
    const optimistic: RoomChatMessage = {
      id: this.nextTempId--,
      conversation_id: -1,
      sender_user_id: -1,
      body: trimmed,
      created_at: new Date().toISOString(),
      ...(hasLines ? { status: "sending" as const, clientId } : {}),
      sourceNpub: "__self__",
      isOwn: true,
    };
    this.optimistic.push(optimistic);
    this.emitMessages();

    if (!hasLines) {
      log("message shown locally only — no other participant in the room yet");
      // No echo will ever arrive to reconcile this via mergeMessage (there's
      // no one to send it to), so persist it here directly.
      this.persistIfEnabled(optimistic);
      return true;
    }

    const targets: string[] = [];
    this.lines.forEach((line, peerNpub) => {
      if (line.socket.send(trimmed)) {
        targets.push(peerNpub);
      }
    });
    log(`message sent to ${targets.length} line(s): ${targets.map(short).join(", ") || "(none)"}`);

    if (targets.length === 0) {
      this.optimistic = this.optimistic.filter((m) => m.clientId !== clientId);
      this.emitMessages();
      return false;
    }
    return true;
  }

  private pruneRecentOwnEchoes(): void {
    const cutoff = Date.now() - OWN_ECHO_DEDUP_WINDOW_MS;
    for (const [key, sentAt] of this.recentOwnEchoes) {
      if (sentAt < cutoff) {
        this.recentOwnEchoes.delete(key);
      }
    }
  }

  /**
   * Tags an incoming message with who wrote it, by matching the sender against
   * OUR OWN pubkey — positively, never by elimination.
   *
   * The tempting shortcut is "a room line is a two-member group, so not-the-peer
   * is me". It is true in principle and wrong to rely on: anything unexpected —
   * a message routed onto the wrong line, a sender field in an unexpected
   * shape — then reads as our own echo, and the dedup below DELETES it. Failing
   * that direction silently loses other people's messages, which is the worst
   * outcome this class has. Matching our own key instead means the same
   * surprises produce a visible, possibly mis-labelled message rather than a
   * missing one.
   */
  private toRoomMessage(line: Line, peerNpub: string, m: ChatMessage): RoomChatMessage {
    const sender = String(m.sender_user_id);
    const isOwn = this.ownHex !== null && sender === this.ownHex;
    if (!isOwn && sender !== line.peerHex) {
      // Neither us nor the peer this line belongs to. Treated as an incoming
      // message (shown, not dropped) and surfaced, because it means routing or
      // identity isn't what this code assumes.
      log(
        `unexpected sender on line ${short(peerNpub)}: sender=${sender.slice(0, 12)}… ` +
          `peer=${line.peerHex.slice(0, 12)}… own=${this.ownHex?.slice(0, 12) ?? "(unresolved)"} — showing as incoming`,
      );
    }
    return { ...m, sourceNpub: peerNpub, isOwn };
  }

  /**
   * A message we send fans out as N distinct real MLS events (one per open
   * line), so our own text comes back once per line, not once total. The
   * first echo (from whichever line responds first) reconciles the single
   * optimistic entry into a real, displayed message; later echoes of the same
   * utterance on other lines are dropped, not shown as repeats.
   *
   * Ownership is decided FIRST, from the sender's pubkey, and only then is
   * anything matched on content — the same two-stage gate `useChat.ts` uses
   * for 1:1 DMs. Matching content first (as this used to) meant a peer who
   * happened to send the same short text as you — "ok", "yes", "thanks" —
   * either had their message silently swallowed as a duplicate of yours, or
   * consumed your still-pending bubble and took its place. Peer text can no
   * longer reach either path.
   */
  private mergeMessage(line: Line, peerNpub: string, incoming: RoomChatMessage): void {
    this.pruneRecentOwnEchoes();

    // Applies to every path, own or not: a message already on this line is
    // never a candidate for reconciliation or for a second render.
    if (line.messages.some((m) => m.id === incoming.id)) {
      return;
    }

    const display = () => {
      line.messages = sortMessages([...line.messages, incoming]);
      this.persistIfEnabled(incoming);
      this.emitMessages();
    };

    if (!incoming.isOwn) {
      display();
      return;
    }

    // Only a genuinely in-flight send can be reconciled. The solo-send path
    // ("alone in the room") deliberately leaves a statusless entry in
    // `optimistic` for the rest of the session; without this filter a later
    // echo would splice away that already-displayed, already-persisted
    // message and leave the new one pending in its place.
    const optimisticIdx = this.optimistic.findIndex(
      (m) => m.status === "sending" && m.body === incoming.body,
    );
    if (optimisticIdx !== -1) {
      this.optimistic.splice(optimisticIdx, 1);
      this.recentOwnEchoes.set(echoKey(incoming), Date.now());
      display();
      return;
    }
    // Checked after the optimistic match, never before, so deliberately
    // repeating yourself still produces a second bubble.
    if (this.recentOwnEchoes.has(echoKey(incoming))) {
      log(`duplicate message ignored (own echo on another line), line ${short(peerNpub)}`);
      return;
    }
    display();
  }

  private emitMessages(): void {
    const all: RoomChatMessage[] = [...this.optimistic];
    this.archivedMessages.forEach((messages) => all.push(...messages));
    this.lines.forEach((line) => all.push(...line.messages));
    this.handlers.onMessagesChanged(sortMessages(all));
  }

  private emitStatus(): void {
    const statuses = new Map<string, LineStatus>();
    this.lines.forEach((line, peerNpub) => statuses.set(peerNpub, line.status));
    this.handlers.onStatusChanged(statuses);
  }
}
