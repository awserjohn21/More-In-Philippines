import { bannerBooking, compactTimeRange, npubsWithRequest, timeStart } from "../../components/Admin/Messages/chatBookingBanner";
import type { LawyerBooking } from "../../components/Admin/Clients/clientRoster";
import type { RescheduleRequest } from "../../components/Admin/dashboardRequests";

const NOW = Date.parse("2030-01-09T11:11:00Z");
const hours = (h: number) => new Date(NOW + h * 3_600_000).toISOString();

const ANA = "npub1ana";
const BEN = "npub1ben";

const booking = (over: Partial<LawyerBooking> & { id: number }): LawyerBooking => ({
  client_id: 1,
  client_npub: ANA,
  start_time: hours(24),
  end_time: hours(25),
  status: "booked",
  attorney_confirmed: true,
  ...over,
});

const request = (over: Partial<RescheduleRequest> & { slot_id: number }): RescheduleRequest => ({
  id: 900 + over.slot_id,
  client_id: 1,
  client_npub: ANA,
  current_start_time: hours(24),
  current_end_time: hours(25),
  requested_start_time: hours(72),
  requested_end_time: hours(73),
  reason: null,
  created_at: hours(-1),
  ...over,
});

describe("bannerBooking", () => {
  it("picks the client's soonest confirmed booking that has not ended", () => {
    const bookings = [
      booking({ id: 1, start_time: hours(48), end_time: hours(49) }),
      booking({ id: 2, start_time: hours(24), end_time: hours(25) }),
    ];
    expect(bannerBooking(bookings, [], ANA, NOW)).toEqual({
      bookingId: 2, start: hours(24), end: hours(25), request: null,
    });
  });

  it("counts a session in progress as ahead", () => {
    const bookings = [booking({ id: 3, start_time: hours(-0.5), end_time: hours(0.5) })];
    expect(bannerBooking(bookings, [], ANA, NOW)?.bookingId).toBe(3);
  });

  it("ignores unverified, cancelled, ended and other clients' bookings", () => {
    const bookings = [
      booking({ id: 1, attorney_confirmed: false }),
      booking({ id: 2, status: "cancelled" }),
      booking({ id: 3, start_time: hours(-5), end_time: hours(-4) }),
      booking({ id: 4, client_npub: BEN }),
    ];
    expect(bannerBooking(bookings, [], ANA, NOW)).toBeNull();
  });

  it("shows the requested booking with its request even when another is sooner", () => {
    const bookings = [
      booking({ id: 1, start_time: hours(24), end_time: hours(25) }),
      booking({ id: 2, start_time: hours(96), end_time: hours(97) }),
    ];
    const req = request({ slot_id: 2, current_start_time: hours(96), current_end_time: hours(97) });
    expect(bannerBooking(bookings, [req], ANA, NOW)).toEqual({
      bookingId: 2, start: hours(96), end: hours(97), request: req,
    });
  });

  it("matches a request to the client through its booking when the request has no npub", () => {
    const bookings = [booking({ id: 5 })];
    const req = request({ slot_id: 5, client_npub: null });
    expect(bannerBooking(bookings, [req], ANA, NOW)?.request).toBe(req);
    expect(bannerBooking(bookings, [req], BEN, NOW)).toBeNull();
  });

  it("takes the request whose booking starts soonest when there are two", () => {
    const bookings = [
      booking({ id: 1, start_time: hours(96), end_time: hours(97) }),
      booking({ id: 2, start_time: hours(48), end_time: hours(49) }),
    ];
    const reqs = [
      request({ slot_id: 1, current_start_time: hours(96), current_end_time: hours(97) }),
      request({ slot_id: 2, current_start_time: hours(48), current_end_time: hours(49) }),
    ];
    expect(bannerBooking(bookings, reqs, ANA, NOW)?.bookingId).toBe(2);
  });

  it("returns null with nothing upcoming and no request", () => {
    expect(bannerBooking([], [], ANA, NOW)).toBeNull();
  });

  it("tolerates non-array input", () => {
    expect(bannerBooking(undefined as unknown as LawyerBooking[], undefined as unknown as RescheduleRequest[], ANA, NOW)).toBeNull();
  });
});

describe("npubsWithRequest", () => {
  it("lists only clients with a pending request", () => {
    const bookings = [booking({ id: 1, client_npub: ANA }), booking({ id: 2, client_npub: BEN })];
    const set = npubsWithRequest(bookings, [request({ slot_id: 1 })]);
    expect([...set]).toEqual([ANA]);
  });

  it("tolerates non-array input", () => {
    expect(npubsWithRequest(null as unknown as LawyerBooking[], null as unknown as RescheduleRequest[]).size).toBe(0);
  });
});

describe("compactTimeRange", () => {
  it("states the AM or PM once when both ends share it", () => {
    expect(compactTimeRange("1:00 PM – 1:50 PM")).toBe("1:00 – 1:50 PM");
  });

  it("keeps both when the session crosses noon", () => {
    expect(compactTimeRange("11:30 AM – 12:20 PM")).toBe("11:30 AM – 12:20 PM");
  });

  it("leaves anything it does not recognise alone", () => {
    expect(compactTimeRange("")).toBe("");
    expect(compactTimeRange("13:00 – 13:50")).toBe("13:00 – 13:50");
  });
});

describe("timeStart", () => {
  it("takes the start of a range", () => {
    expect(timeStart("2:00 PM – 2:50 PM")).toBe("2:00 PM");
    expect(timeStart("")).toBe("");
  });
});
