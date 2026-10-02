import { openDB, deleteDB, type IDBPDatabase } from "idb";
import type { ChatMessage } from "./chatSocket";
import { idCompare } from "./chatMessageOrder";

/**
 * Per-user IndexedDB read cache for chat messages. One database per npub
 * (name includes the npub) so "cleared on logout" and cross-user isolation
 * on a shared device are both just "delete this database" — no filtering
 * needed. Only ever holds real, server-confirmed messages: optimistic/failed
 * entries from useChat's send flow never reach this module.
 *
 * Every export feature-detects `indexedDB` and never throws: the cache is a
 * nice-to-have, so any failure (quota, private-mode, missing API in a test
 * environment) degrades to "no cache," not a broken chat.
 */

const DB_VERSION = 1;
const STORE_NAME = "messages";
const PEER_INDEX = "by_peer";
const MAX_CACHED_MESSAGES_PER_PEER = 200;

const canUseIndexedDB = () => typeof indexedDB !== "undefined";

const dbName = (npub: string) => `chat-cache-v${DB_VERSION}-${npub}`;

const cacheKey = (peerNpub: string, id: ChatMessage["id"]) => `${peerNpub}::${id}`;

const openCacheDb = (npub: string): Promise<IDBPDatabase> =>
	openDB(dbName(npub), DB_VERSION, {
		upgrade(db) {
			const store = db.createObjectStore(STORE_NAME, { keyPath: "cacheKey" });
			store.createIndex(PEER_INDEX, "peerNpub");
		},
	});

/**
 * A row with no text and no attachment is never a real message -- nothing the composer sends is
 * empty -- but older MLS builds cached video-room chat challenge traffic this way (a 1:1 chat that
 * had been wrongly joined to a room line's group). Skipped on every read, so such rows stop showing
 * as empty bubbles, blank previews and phantom unread counts without needing a migration.
 */
function isBlankRow(m: Pick<ChatMessage, "body" | "attachments">): boolean {
	return !m.body?.trim() && !m.attachments?.length;
}

export async function getCachedMessages(npub: string, peerNpub: string): Promise<ChatMessage[]> {
	if (!canUseIndexedDB()) {
		return [];
	}
	try {
		const db = await openCacheDb(npub);
		const rows = await db.getAllFromIndex(STORE_NAME, PEER_INDEX, peerNpub);
		db.close();
		return rows
			.filter((row) => !isBlankRow(row as ChatMessage))
			.map((row) => {
				const message = { ...row } as ChatMessage & { cacheKey?: string; peerNpub?: string };
				delete message.cacheKey;
				delete message.peerNpub;
				return message as ChatMessage;
			})
			.sort((a, b) => {
				const t = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
				return t !== 0 ? t : idCompare(a.id, b.id);
			});
	} catch {
		return [];
	}
}

export async function putCachedMessages(
	npub: string,
	peerNpub: string,
	messages: ChatMessage[],
): Promise<void> {
	if (!canUseIndexedDB() || messages.length === 0) {
		return;
	}
	try {
		const db = await openCacheDb(npub);
		const tx = db.transaction(STORE_NAME, "readwrite");
		for (const message of messages) {
			await tx.store.put({ ...message, cacheKey: cacheKey(peerNpub, message.id), peerNpub });
		}
		await tx.done;
		await trimToRetentionCap(db, peerNpub);
		db.close();
	} catch {
		// Cache write failures are non-fatal; the chat still works over the transport.
	}
}

async function trimToRetentionCap(db: IDBPDatabase, peerNpub: string): Promise<void> {
	const rows = await db.getAllFromIndex(STORE_NAME, PEER_INDEX, peerNpub);
	const overflow = rows.length - MAX_CACHED_MESSAGES_PER_PEER;
	if (overflow <= 0) {
		return;
	}
	// Sort oldest-first by the actual message data (index tie-break order is by
	// cacheKey string, which does not sort ids numerically), then drop the overflow.
	rows.sort((a, b) => {
		const t = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
		return t !== 0 ? t : idCompare(a.id, b.id);
	});
	const tx = db.transaction(STORE_NAME, "readwrite");
	for (const row of rows.slice(0, overflow)) {
		await tx.store.delete(row.cacheKey);
	}
	await tx.done;
}

/** The newest cached message for a peer, plus every cached message's minimal shape for unread
 * counting (see `countUnreadSince`). */
export interface CachedPeerActivity {
	latest: { createdAt: string; body: string; senderUserId: string | number };
	messages: { createdAt: string; senderUserId: string | number }[];
}

/**
 * Per-peer cached activity across every conversation for this account, in one pass.
 *
 * Exists for the conversation-list sidebar's stale-preview/stale-date/stale-unread bug: under
 * the MLS transport, no message ever reaches the backend (`MlsChatSocket.publish` only touches
 * Nostr relays), so the server's `conversations.last_message_at`/`last_message_body`/
 * `unread_count` never advance past whatever last hit `POST /api/chat/send` (booking/payment
 * notifications) -- a conversation can be active today and still show "No messages" and a
 * months-old date. This cache is written transport-agnostically from `useChat.ts` regardless of
 * which transport is active, so the true activity per peer is already here; the conversation-list
 * `mapConversation`/`loadConversations` just needs to read it and merge with the server's values.
 *
 * One `getAll()` over the whole store (not `getAllFromIndex` once per conversation, which would
 * reopen the database N times) -- this cache is capped at 200 rows per peer, so a full scan is
 * cheap even with a dozen conversations.
 */
export async function getCachedPeerActivity(npub: string): Promise<Map<string, CachedPeerActivity>> {
	const activity = new Map<string, CachedPeerActivity>();
	if (!canUseIndexedDB()) {
		return activity;
	}
	try {
		const db = await openCacheDb(npub);
		const rows = await db.getAll(STORE_NAME);
		db.close();
		for (const row of rows as (ChatMessage & { peerNpub?: string })[]) {
			const peer = row.peerNpub;
			if (!peer || isBlankRow(row)) continue;
			let entry = activity.get(peer);
			if (!entry) {
				entry = {
					latest: { createdAt: row.created_at, body: row.body, senderUserId: row.sender_user_id },
					messages: [],
				};
				activity.set(peer, entry);
			}
			entry.messages.push({ createdAt: row.created_at, senderUserId: row.sender_user_id });
			if (new Date(row.created_at).getTime() > new Date(entry.latest.createdAt).getTime()) {
				entry.latest = { createdAt: row.created_at, body: row.body, senderUserId: row.sender_user_id };
			}
		}
		return activity;
	} catch {
		return activity;
	}
}

/**
 * How many of `messages` are from the peer -- `senderUserId` matches one of `peerIdentifiers`
 * (their numeric Postgres id under the WebSocket transport, their hex pubkey under Nostr/MLS,
 * see `ChatMessage.sender_user_id`'s doc comment) -- and strictly newer than `lastReadAt`
 * (`null` means nothing has ever been marked read on this device, so every peer message counts).
 */
export function countUnreadSince(
	messages: { createdAt: string; senderUserId: string | number }[],
	peerIdentifiers: (string | number)[],
	lastReadAt: string | null,
): number {
	if (peerIdentifiers.length === 0) return 0;
	const lastReadMs = lastReadAt ? new Date(lastReadAt).getTime() : null;
	return messages.reduce((count, m) => {
		const fromPeer = peerIdentifiers.includes(m.senderUserId);
		const isNew = lastReadMs === null || new Date(m.createdAt).getTime() > lastReadMs;
		return fromPeer && isNew ? count + 1 : count;
	}, 0);
}

export async function clearChatCache(npub: string): Promise<void> {
	if (!canUseIndexedDB()) {
		return;
	}
	try {
		// Imported statically above: this module already loads idb at the top level, so a
		// dynamic import here bought no code splitting and the bundler flagged it as
		// ineffective.
		await deleteDB(dbName(npub));
	} catch {
		// Best-effort; nothing else to do if the delete itself fails.
	}
}
