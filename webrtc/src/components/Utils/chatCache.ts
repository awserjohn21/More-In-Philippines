import { openDB, type IDBPDatabase } from "idb";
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

export async function clearChatCache(npub: string): Promise<void> {
	if (!canUseIndexedDB()) {
		return;
	}
	try {
		const { deleteDB } = await import("idb");
		await deleteDB(dbName(npub));
	} catch {
		// Best-effort; nothing else to do if the delete itself fails.
	}
}
