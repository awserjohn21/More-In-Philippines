import "fake-indexeddb/auto";
import { openDB } from "idb";

// Only resolveRoomChatOwnerKey reads this (through the chat signer). Mocked so
// the real module (and whatever it pulls in) never loads under jsdom.
jest.mock("../../components/Utils/AuthContext", () => ({ getNamespacedAccountInfo: jest.fn(() => ({})) }));

import {
	appendRoomChatMessage,
	clearRoomChatHistory,
	resolveRoomChatOwnerKey,
	getRoomChatHistory,
	sweepStaleRoomChatHistory,
} from "../../components/Utils/roomChatCache";
import type { RoomChatMessage } from "../../components/Utils/roomMlsManager";
import { getNamespacedAccountInfo } from "../../components/Utils/AuthContext";

const OWNER = "a".repeat(64);
const OTHER_OWNER = "b".repeat(64);

const msg = (id: string, body: string): RoomChatMessage => ({
	id,
	conversation_id: -1,
	sender_user_id: "peer",
	body,
	created_at: new Date().toISOString(),
	sourceNpub: "npub1peer",
	isOwn: false,
});

const dbNames = async () => (await indexedDB.databases()).map((d) => d.name).sort();

/** Creates a database under an exact name, the way an older build would have. */
const seedLegacy = async (name: string) => {
	const db = await openDB(name, 1, {
		upgrade(d) {
			d.createObjectStore("messages", { keyPath: "storageId" });
		},
	});
	db.close();
};

beforeEach(async () => {
	for (const name of await dbNames()) {
		if (name) indexedDB.deleteDatabase(name);
	}
});

test("each session epoch keeps its own history", async () => {
	await appendRoomChatMessage(OWNER, "room1", 3, msg("e3", "epoch three"));
	await appendRoomChatMessage(OWNER, "room1", 4, msg("e4", "epoch four"));

	expect((await getRoomChatHistory(OWNER, "room1", 3)).map((m) => m.body)).toEqual(["epoch three"]);
	expect((await getRoomChatHistory(OWNER, "room1", 4)).map((m) => m.body)).toEqual(["epoch four"]);
});

test("the sweep removes other epochs and legacy names, but not the current epoch, other rooms or other owners", async () => {
	await appendRoomChatMessage(OWNER, "room1", 3, msg("old", "ended session"));
	await appendRoomChatMessage(OWNER, "room1", 4, msg("cur", "current session"));
	await appendRoomChatMessage(OWNER, "room12", 1, msg("r12", "a different room"));
	// Room 123 shares room 12's leading characters; the prefix must not match it.
	await appendRoomChatMessage(OWNER, "room123", 1, msg("r123", "a room that starts the same"));
	await appendRoomChatMessage(OTHER_OWNER, "room1", 3, msg("theirs", "another account"));
	await seedLegacy(`room-chat-cache-v1-${OWNER}-room1`);
	await seedLegacy("room-chat-cache-v1-room1");

	await sweepStaleRoomChatHistory(OWNER, "room1", 4);

	expect(await dbNames()).toEqual(
		[
			`room-chat-cache-v2-${OWNER}-room1-4`,
			`room-chat-cache-v2-${OWNER}-room12-1`,
			`room-chat-cache-v2-${OWNER}-room123-1`,
			`room-chat-cache-v2-${OTHER_OWNER}-room1-3`,
		].sort(),
	);
	expect((await getRoomChatHistory(OWNER, "room1", 4)).map((m) => m.body)).toEqual(["current session"]);
});

test("sweeping room 12 leaves room 123 alone", async () => {
	await appendRoomChatMessage(OWNER, "room123", 1, msg("r123", "keep me"));

	await sweepStaleRoomChatHistory(OWNER, "room12", 9);

	expect(await dbNames()).toEqual([`room-chat-cache-v2-${OWNER}-room123-1`]);
});

test("End Session's clear removes every epoch for the room, and nothing else", async () => {
	await appendRoomChatMessage(OWNER, "room1", 3, msg("a", "old"));
	await appendRoomChatMessage(OWNER, "room1", 4, msg("b", "current"));
	await appendRoomChatMessage(OWNER, "room2", 4, msg("c", "other room"));
	await appendRoomChatMessage(OTHER_OWNER, "room1", 4, msg("d", "other account"));

	await clearRoomChatHistory(OWNER, "room1");

	expect(await dbNames()).toEqual(
		[`room-chat-cache-v2-${OWNER}-room2-4`, `room-chat-cache-v2-${OTHER_OWNER}-room1-4`].sort(),
	);
});

test("without indexedDB.databases(), clear falls back to the epoch the room was last opened under", async () => {
	await sweepStaleRoomChatHistory(OWNER, "room1", 7);
	await appendRoomChatMessage(OWNER, "room1", 7, msg("a", "current"));

	const original = indexedDB.databases;
	try {
		// @ts-expect-error -- simulating a browser without the enumeration API
		indexedDB.databases = undefined;
		await clearRoomChatHistory(OWNER, "room1");
	} finally {
		indexedDB.databases = original;
	}

	expect(await dbNames()).toEqual([]);
});

// An extension login has no nsec to derive the owner from; its stored pubkey files the rows.
test("an extension login's room history is filed under its own pubkey", () => {
	(getNamespacedAccountInfo as jest.Mock).mockReturnValueOnce({ signerType: "nip-07", pubkey: OWNER });
	expect(resolveRoomChatOwnerKey()).toBe(OWNER);
});
