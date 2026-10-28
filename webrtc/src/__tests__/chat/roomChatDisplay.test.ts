import { formatRoomTime, roomMessageStatus } from "../../components/Chat/roomChatDisplay";

// The video room chat's tick and time: a clock while your message is going out, one tick once
// every participant was sent it, and nothing where a tick would claim more than happened.
describe("roomMessageStatus", () => {
  const none = { pending: [], failed: [], left: [] };

  it("shows the clock while the send is still in flight", () => {
    expect(roomMessageStatus({ isMine: true, status: "sending" })).toBe("sending");
    expect(roomMessageStatus({ isMine: true, delivery: { ...none, pending: ["npub1maria"] } })).toBe("sending");
  });

  it("shows one tick once every participant was sent it", () => {
    expect(roomMessageStatus({ isMine: true })).toBe("sent");
  });

  it.each([
    ["failed for someone", { isMine: true, delivery: { ...none, failed: ["npub1maria"] } }],
    ["someone left before it was delivered", { isMine: true, delivery: { ...none, left: ["npub1maria"] } }],
    ["sent while alone in the room", { isMine: true, localOnly: true }],
    ["someone else's message", { isMine: false }],
  ])("shows no tick when %s", (_case, input) => {
    expect(roomMessageStatus(input)).toBeUndefined();
  });
});

describe("formatRoomTime", () => {
  it("shows the time of day", () => {
    expect(formatRoomTime(new Date(2026, 9, 19, 14, 5).getTime())).toBe("2:05 PM");
  });

  it("shows nothing when the message carried no usable time", () => {
    expect(formatRoomTime(undefined)).toBe("");
    expect(formatRoomTime(Number.NaN)).toBe("");
  });
});
