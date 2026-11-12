// Whether a pro bono client may message their lawyer, and the status line both sides see in the chat.
// A client with a pro bono request can only read the lawyer's messages until the lawyer taps Allow
// chat; the lawyer then gets no alert or unread count from them. The server decides
// (`/api/chat/gate`); this keeps the last answer per chat so a failed check falls back to it, and
// with no answer ever, the chat is open.
import { useCallback, useEffect, useState } from "react";
import api from "../Utils/apiClient";

export interface ChatGate {
  can_send: boolean;
  silenced: boolean;
  can_change: boolean;
  pro_bono: boolean;
  status: string | null;
  starts_at: string | null;
}

const GATE_KEY = (peerNpub: string) => `chat_gate:${peerNpub}`;
const SILENCED_KEY = "chat_silenced_peers";

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Best-effort: without it a failed check opens the chat rather than using the last answer.
  }
}

export async function fetchChatGate(peerNpub: string): Promise<ChatGate | null> {
  try {
    const { data } = await api.get<ChatGate>(`/api/chat/gate/${peerNpub}`);
    writeJson(GATE_KEY(peerNpub), data);
    return data;
  } catch {
    return readJson<ChatGate>(GATE_KEY(peerNpub));
  }
}

export async function setChatAllowed(clientNpub: string, allowed: boolean): Promise<ChatGate> {
  const { data } = await api.put<ChatGate>(`/api/chat/gate/${clientNpub}`, { allowed });
  writeJson(GATE_KEY(clientNpub), data);
  rememberSilenced(clientNpub, data.silenced);
  return data;
}

/** The lawyer's silenced clients, from each conversation list load (`silenced` on a row). */
export function rememberSilencedPeers(rows: { peer_npub: string; silenced?: boolean }[]): void {
  writeJson(SILENCED_KEY, rows.filter((r) => r.silenced).map((r) => r.peer_npub));
}

function rememberSilenced(peerNpub: string, silenced: boolean): void {
  const current = new Set(readJson<string[]>(SILENCED_KEY) ?? []);
  if (silenced) current.add(peerNpub);
  else current.delete(peerNpub);
  writeJson(SILENCED_KEY, [...current]);
}

/** A message from this peer raises no alert. */
export function isSilencedPeer(peerNpub: string): boolean {
  return (readJson<string[]>(SILENCED_KEY) ?? []).includes(peerNpub);
}

/** The gate for the open chat, refetched when the peer changes. `null` means open. */
export function useChatGate(peerNpub: string | null) {
  const [gate, setGate] = useState<ChatGate | null>(null);

  useEffect(() => {
    setGate(peerNpub ? readJson<ChatGate>(GATE_KEY(peerNpub)) : null);
    if (!peerNpub) return;
    let active = true;
    void fetchChatGate(peerNpub).then((g) => {
      if (active) setGate(g);
    });
    return () => {
      active = false;
    };
  }, [peerNpub]);

  /** The lawyer's Allow chat inside the chat. Closing it again is only on the screening queue. */
  const setAllowed = useCallback(
    async (allowed: boolean) => {
      if (!peerNpub) return;
      setGate(await setChatAllowed(peerNpub, allowed));
    },
    [peerNpub],
  );

  return { gate, setAllowed };
}
