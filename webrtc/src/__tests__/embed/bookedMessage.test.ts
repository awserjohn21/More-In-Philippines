import { cancelBy } from "../../components/Routes/bookedMessage";

// The done screen states the server's cancel cutoff (36 h before a confirmed booking's start).
describe("cancelBy", () => {
  const start = new Date(2026, 10, 14, 15, 0);

  it("names the moment 36 hours before the start", () => {
    const now = new Date(2026, 10, 12, 9, 0).getTime();
    expect(cancelBy(start, now)).toBe(new Date(2026, 10, 13, 3, 0).toLocaleString(undefined, {
      weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    }));
  });

  it("is undefined once the cutoff has passed or the start is unknown", () => {
    expect(cancelBy(start, new Date(2026, 10, 13, 3, 0).getTime())).toBeUndefined();
    expect(cancelBy(null, 0)).toBeUndefined();
  });
});
