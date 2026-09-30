/**
 * roomChatGate — the pure decision behind the room chat's encryption pill and
 * composer lock. The rule under test: a message may only be sent when EVERY
 * other participant has an open line, and no warning state (a failed relay
 * check, an unresolved identity) may open the composer early.
 */
import { roomChatGate, type RoomChatGateInput } from "../../components/Chat/roomChatGate";
import type { LineStatus } from "../../components/Utils/roomMlsManager";

const lines = (...statuses: LineStatus[]) => new Map(statuses.map((s, i) => [`npub${i}`, s]));

const input = (over: Partial<RoomChatGateInput> = {}): RoomChatGateInput => ({
  mlsSupported: true,
  ownKeyResolved: true,
  relayDegraded: false,
  expectedLineCount: 2,
  lineStatuses: lines("open", "open"),
  ...over,
});

test("every line open: encrypted and sendable", () => {
  expect(roomChatGate(input())).toEqual({ badge: "encrypted", canCompose: true });
});

test("alone in the room: sendable, nobody to miss the message", () => {
  expect(roomChatGate(input({ expectedLineCount: 0, lineStatuses: new Map() }))).toEqual({
    badge: "encrypted",
    canCompose: true,
  });
});

test("one line still connecting: partial and blocked", () => {
  expect(roomChatGate(input({ lineStatuses: lines("open", "connecting") }))).toEqual({
    badge: "partial",
    canCompose: false,
  });
});

test("a degraded relay check never opens the composer while a line is still connecting", () => {
  // The regression: "degraded" used to be returned before the lines were
  // looked at, and was not one of the states that locked the composer.
  expect(roomChatGate(input({ relayDegraded: true, lineStatuses: lines("open", "connecting") }))).toEqual({
    badge: "degraded",
    canCompose: false,
  });
});

test("degraded but every line open: warns, still sendable", () => {
  expect(roomChatGate(input({ relayDegraded: true }))).toEqual({ badge: "degraded", canCompose: true });
});

test("no resolved own key: unavailable and blocked", () => {
  // The regression: gating on the in-memory npub (empty right after a hard
  // reload) labelled the pill "Unavailable" and left the composer OPEN.
  expect(roomChatGate(input({ ownKeyResolved: false }))).toEqual({ badge: "unavailable", canCompose: false });
});

test("no WebAssembly: unavailable and blocked", () => {
  expect(roomChatGate(input({ mlsSupported: false }))).toEqual({ badge: "unavailable", canCompose: false });
});

test("a failed line with another open: partial and blocked", () => {
  expect(roomChatGate(input({ lineStatuses: lines("open", "failed") }))).toEqual({
    badge: "partial",
    canCompose: false,
  });
});

test("nothing open, one still trying: connecting and blocked", () => {
  expect(roomChatGate(input({ lineStatuses: lines("connecting", "failed") }))).toEqual({
    badge: "connecting",
    canCompose: false,
  });
});

test("nothing open, nothing trying: unreachable and blocked", () => {
  expect(roomChatGate(input({ lineStatuses: lines("failed", "failed") }))).toEqual({
    badge: "unreachable",
    canCompose: false,
  });
});

test("an expected peer with no line at all still blocks", () => {
  // e.g. a roster npub the manager refused to open a line for.
  expect(roomChatGate(input({ expectedLineCount: 2, lineStatuses: lines("open") }))).toEqual({
    badge: "partial",
    canCompose: false,
  });
});
