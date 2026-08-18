import { MlsChatSocket } from "./mlsChatSocket";
import type { ChatSocketHandlers, ChatMessage } from "./chatSocket";
import { idCompare } from "./chatMessageOrder";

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

/** 5-participant room cap (SessionPage.tsx) → at most 4 *other* participants. */
const MAX_LINES = 4;

/** How long an own-message's exact text is remembered for cross-line dedup
 * after it's first displayed — see `mergeMessage` below. Generous enough to
 * cover normal fan-out latency across a handful of lines, short enough that
 * a deliberately repeated identical message later isn't silently dropped. */
const OWN_ECHO_DEDUP_WINDOW_MS = 15_000;

export type LineStatus = "connecting" | "open";

export interface RoomChatMessage extends ChatMessage {
  /** Which pairwise line (the other participant's npub) this message arrived
   * on. Not meaningful for the local user's own optimistic entries. */
  sourceNpub: string;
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
  private optimistic: RoomChatMessage[] = [];
  /** Own message bodies displayed recently, so an echo of the same text
   * arriving on a second/third line isn't shown again as a new message —
   * see OWN_ECHO_DEDUP_WINDOW_MS. */
  private recentOwnBodies = new Map<string, number>();
  private nextTempId = -1;
  private handlers: RoomMlsManagerHandlers;
  private closed = false;

  constructor(handlers: RoomMlsManagerHandlers) {
    this.handlers = handlers;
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
    log(`line opening for ${short(peerNpub)} (${this.lines.size + 1}/${MAX_LINES} lines)`);

    const line: Line = { socket: null as unknown as MlsChatSocket, status: "connecting", messages: [] };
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
        line.messages = sortMessages(history.map((m) => ({ ...m, sourceNpub: peerNpub })));
        this.emitMessages();
      },
      onMessage: (m) => {
        this.mergeMessage(line, peerNpub, { ...m, sourceNpub: peerNpub });
      },
      onError: (code) => {
        log(`line error (${short(peerNpub)}): ${code}`);
      },
    };
    line.socket = new MlsChatSocket(peerNpub, socketHandlers);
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
    if (this.closed || !trimmed || this.lines.size === 0) {
      return false;
    }

    const clientId = crypto.randomUUID();
    const optimistic: RoomChatMessage = {
      id: this.nextTempId--,
      conversation_id: -1,
      sender_user_id: -1,
      body: trimmed,
      created_at: new Date().toISOString(),
      status: "sending",
      clientId,
      sourceNpub: "__self__",
    };
    this.optimistic.push(optimistic);
    this.emitMessages();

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

  private pruneRecentOwnBodies(): void {
    const cutoff = Date.now() - OWN_ECHO_DEDUP_WINDOW_MS;
    for (const [body, sentAt] of this.recentOwnBodies) {
      if (sentAt < cutoff) {
        this.recentOwnBodies.delete(body);
      }
    }
  }

  /**
   * A message we send fans out as N distinct real MLS events (one per open
   * line), so our own text comes back once per line, not once total. The
   * first echo (from whichever line responds first) reconciles the single
   * optimistic entry into a real, displayed message; later echoes of the
   * exact same text within the dedup window are the same utterance arriving
   * on other lines and are dropped, not shown as repeats.
   */
  private mergeMessage(line: Line, peerNpub: string, incoming: RoomChatMessage): void {
    this.pruneRecentOwnBodies();

    const optimisticIdx = this.optimistic.findIndex((m) => m.body === incoming.body);
    if (optimisticIdx !== -1) {
      this.optimistic.splice(optimisticIdx, 1);
      this.recentOwnBodies.set(incoming.body, Date.now());
      line.messages = sortMessages([...line.messages, incoming]);
      this.emitMessages();
      return;
    }
    if (this.recentOwnBodies.has(incoming.body)) {
      log(`duplicate message ignored (own echo on another line), line ${short(peerNpub)}`);
      return;
    }
    if (line.messages.some((m) => m.id === incoming.id)) {
      return;
    }
    line.messages = sortMessages([...line.messages, incoming]);
    this.emitMessages();
  }

  private emitMessages(): void {
    const all: RoomChatMessage[] = [...this.optimistic];
    this.lines.forEach((line) => all.push(...line.messages));
    this.handlers.onMessagesChanged(sortMessages(all));
  }

  private emitStatus(): void {
    const statuses = new Map<string, LineStatus>();
    this.lines.forEach((line, peerNpub) => statuses.set(peerNpub, line.status));
    this.handlers.onStatusChanged(statuses);
  }
}
