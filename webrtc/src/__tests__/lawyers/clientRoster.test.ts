import {
  allDatesPassed,
  datePassed,
  matterSubline,
  shortNpub,
  splitMatterBookings,
  type LawyerBooking,
  type Matter,
} from "../../components/Admin/Clients/clientRoster";

/**
 * The Clients tab's list comes from `GET /api/matters` one page at a time, ordered and counted in
 * SQL (asserted by the Postman `matters` collection). What the browser still owns is turning one
 * client's bookings into the file panel's sections, and the short labels on each row.
 */

const NOW = Date.parse("2026-10-28T06:00:00Z");

const booking = (over: Partial<LawyerBooking>): LawyerBooking => ({
  id: 1,
  client_id: 7,
  client_npub: "npub1client",
  matter_id: 100,
  start_time: "2026-11-02T09:00:00Z",
  end_time: "2026-11-02T10:00:00Z",
  status: "booked",
  attorney_confirmed: true,
  ...over,
});

const matter = (over: Partial<Matter>): Matter => ({
  id: 100,
  client_id: 7,
  client_npub: "npub1client",
  title: "Consultation matter",
  status: "open",
  created_at: "2026-09-01T00:00:00Z",
  consultations: 1,
  last_consultation: null,
  next_consultation: null,
  awaiting_confirmation: 0,
  ...over,
});

describe("splitting one client's bookings for the file panel", () => {
  it("puts unconfirmed bookings under verification, soonest first, whatever their date", () => {
    const { pending } = splitMatterBookings([
      booking({ id: 2, attorney_confirmed: false, start_time: "2026-07-30T08:00:00Z", end_time: "2026-07-30T09:00:00Z" }),
      booking({ id: 1, attorney_confirmed: false, start_time: "2026-07-25T08:00:00Z", end_time: "2026-07-25T09:00:00Z" }),
    ], NOW);
    expect(pending.map((b) => b.id)).toEqual([1, 2]);
  });

  it("lists confirmed sessions ahead soonest first and those behind latest first", () => {
    const { pending, upcoming, past } = splitMatterBookings([
      booking({ id: 1, start_time: "2026-10-01T09:00:00Z", end_time: "2026-10-01T10:00:00Z" }),
      booking({ id: 2, start_time: "2026-11-20T09:00:00Z", end_time: "2026-11-20T10:00:00Z" }),
      booking({ id: 3, start_time: "2026-10-20T09:00:00Z", end_time: "2026-10-20T10:00:00Z" }),
      booking({ id: 4, start_time: "2026-11-02T09:00:00Z", end_time: "2026-11-02T10:00:00Z" }),
    ], NOW);
    expect(pending).toEqual([]);
    expect(upcoming.map((b) => b.id)).toEqual([4, 2]);
    expect(past.map((b) => b.id)).toEqual([3, 1]);
  });

  it("counts a session still in progress as ahead, not done", () => {
    const { upcoming, past } = splitMatterBookings([
      booking({ id: 5, start_time: "2026-10-28T05:30:00Z", end_time: "2026-10-28T06:30:00Z" }),
    ], NOW);
    expect(upcoming.map((b) => b.id)).toEqual([5]);
    expect(past).toEqual([]);
  });

  it("ignores anything that is not a booked slot", () => {
    const split = splitMatterBookings([booking({ status: "cancelled" }), booking({ status: "pending" })], NOW);
    expect(split).toEqual({ pending: [], upcoming: [], past: [] });
  });
});

describe("dates that have already gone by", () => {
  it("marks a booking whose start is behind us", () => {
    expect(datePassed(booking({ start_time: "2026-07-25T08:00:00Z" }), NOW)).toBe(true);
    expect(datePassed(booking({ start_time: "2026-11-02T09:00:00Z" }), NOW)).toBe(false);
  });

  it("treats an unparseable time as not passed rather than flagging it", () => {
    expect(datePassed(booking({ start_time: "not a date" }), NOW)).toBe(false);
  });

  it("says all have passed only when every one has", () => {
    const past = booking({ start_time: "2026-07-25T08:00:00Z" });
    const ahead = booking({ start_time: "2026-11-02T09:00:00Z" });
    expect(allDatesPassed([past, past], NOW)).toBe(true);
    expect(allDatesPassed([past, ahead], NOW)).toBe(false);
    expect(allDatesPassed([], NOW)).toBe(false);
  });
});

describe("row labels", () => {
  it("shortens a long key to its start and end", () => {
    expect(shortNpub("npub1m7lzt4j4nff4gohytxx9qqqqqjtvlf")).toBe("npub1m7l…jtvlf");
  });

  it("leaves a short key alone", () => {
    expect(shortNpub("npub1abc")).toBe("npub1abc");
  });

  const fmt = (iso: string) => `<${iso.slice(0, 10)}>`;

  it("leads with the next session when one is booked", () => {
    expect(matterSubline(matter({ next_consultation: "2026-11-02T09:00:00Z", last_consultation: "2026-10-01T10:00:00Z" }), fmt))
      .toBe("Next: <2026-11-02>");
  });

  it("falls back to the last session, then to none", () => {
    expect(matterSubline(matter({ last_consultation: "2026-10-01T10:00:00Z" }), fmt)).toBe("Last: <2026-10-01>");
    expect(matterSubline(matter({}), fmt)).toBe("No sessions yet");
  });
});
