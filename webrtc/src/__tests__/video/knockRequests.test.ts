import { mergeKnock } from "../../components/Video/knockRequests";

describe("mergeKnock", () => {
  it("keeps two clients who share a display name when their accounts differ", () => {
    const first = mergeKnock([], { peerId: "a", displayName: "Participant", userId: 1 });
    const both = mergeKnock(first, { peerId: "b", displayName: "Participant", userId: 2 });

    expect(both.map((r) => r.peerId)).toEqual(["a", "b"]);
  });

  it("replaces a refreshed client's row, since the same account gets a new peer id", () => {
    const first = mergeKnock([], { peerId: "a", displayName: "Ana", userId: 1 });
    const after = mergeKnock(first, { peerId: "a2", displayName: "Ana", userId: 1 });

    expect(after.map((r) => r.peerId)).toEqual(["a2"]);
  });

  it("ignores a knock from a peer already listed", () => {
    const first = mergeKnock([], { peerId: "a", displayName: "Ana", userId: 1 });

    expect(mergeKnock(first, { peerId: "a", displayName: "Ana", userId: 1 })).toBe(first);
  });

  it("falls back to the display name when the server sent no user id", () => {
    const first = mergeKnock([], { peerId: "a", displayName: "Ana" });
    const after = mergeKnock(first, { peerId: "a2", displayName: "Ana" });

    expect(after.map((r) => r.peerId)).toEqual(["a2"]);
  });
});
