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

export async function getCachedMessages(npub: string, peerNpub: string): Promise<ChatMessage[]> {
	if (!canUseIndexedDB()) {
		return [];
	}
	try {
		const db = await openCacheDb(npub);
		const rows = await db.getAllFromIndex(STORE_NAME, PEER_INDEX, peerNpub);
		db.close();
		return rows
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

/**
 * The max `created_at` cached per peer, across every conversation for this account.
 *
 * Exists for the conversation-list sidebar's stale-date bug: under the MLS transport, no message
 * ever reaches the backend (`MlsChatSocket.publish` only touches Nostr relays), so the server's
 * `conversations.last_message_at` never advances past whatever last hit `POST /api/chat/send`
 * (booking/payment notifications) -- a conversation can be active today and still show a
 * months-old date. This cache is written transport-agnostically from `useChat.ts` regardless of
 * which transport is active, so the true last-message time per peer is already here; the
 * conversation-list `mapConversation` just needs to read it and merge with the server's value.
 *
 * One `getAll()` over the whole store (not `getAllFromIndex` once per conversation, which would
 * reopen the database N times) -- this cache is capped at 200 rows per peer, so a full scan is
 * cheap even with a dozen conversations.
 */
export async function getLatestCachedMessageAtByPeer(npub: string): Promise<Map<string, string>> {
	const latest = new Map<string, string>();
	if (!canUseIndexedDB()) {
		return latest;
	}
	try {
		const db = await openCacheDb(npub);
		const rows = await db.getAll(STORE_NAME);
		db.close();
		for (const row of rows as (ChatMessage & { peerNpub?: string })[]) {
			const peer = row.peerNpub;
			if (!peer) continue;
			const existing = latest.get(peer);
			if (!existing || new Date(row.created_at).getTime() > new Date(existing).getTime()) {
				latest.set(peer, row.created_at);
			}
		}
		return latest;
	} catch {
		return latest;
	}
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
