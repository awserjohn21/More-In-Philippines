import {
  byRecentActivity,
  pendingByMatter,
  type LawyerBooking,
  type Matter,
} from "../../components/Admin/Clients/clientRoster";

/**
 * The Clients tab is built on matters now, and the consultation counts and first/last/next dates
 * that `summariseClients` used to derive in the browser are columns of `GET /api/matters`,
 * computed in SQL. That arithmetic is asserted where it lives -- the Postman `matters` collection
 * checks each matter's numbers against the lawyer's own booking list. What is left to test here
 * is the small amount of logic the browser still owns: attaching a waiting request to its matter,
 * and ordering.
 */

const booking = (over: Partial<LawyerBooking>): LawyerBooking => ({
  id: 1,
  client_id: 7,
  client_npub: "npub1client",
  matter_id: 100,
  start_time: "2026-09-25T09:00:00Z",
  end_time: "2026-09-25T10:00:00Z",
  status: "booked",
  attorney_confirmed: false,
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

describe("attaching waiting requests to their matter", () => {
  it("keys each request by matter_id, so one client's two matters keep their own requests", () => {
    // The reason the key is matter_id and not client_id: matching on the client would have put
    // both of these under whichever of the client's matters came first.
    const grouped = pendingByMatter([
      booking({ id: 1, matter_id: 100 }),
      booking({ id: 2, matter_id: 200 }),
      booking({ id: 3, matter_id: 100 }),
    ]);

    expect(grouped.get(100)?.map((b) => b.id)).toEqual([1, 3]);
    expect(grouped.get(200)?.map((b) => b.id)).toEqual([2]);
  });

  it("keeps only booked requests the lawyer has not confirmed", () => {
    const grouped = pendingByMatter([
      booking({ id: 1, attorney_confirmed: false }),
      booking({ id: 2, attorney_confirmed: true }),
      booking({ id: 3, status: "cancelled", attorney_confirmed: false }),
      booking({ id: 4, status: "pending", attorney_confirmed: false }),
    ]);

    expect(grouped.get(100)?.map((b) => b.id)).toEqual([1]);
  });

  it("ignores a booking that belongs to no matter", () => {
    const grouped = pendingByMatter([
      booking({ id: 1, matter_id: null }),
      booking({ id: 2, matter_id: undefined }),
    ]);
    expect(grouped.size).toBe(0);
  });

  it("lists the soonest request first", () => {
    const grouped = pendingByMatter([
      booking({ id: 1, start_time: "2026-10-05T09:00:00Z" }),
      booking({ id: 2, start_time: "2026-09-26T09:00:00Z" }),
    ]);
    expect(grouped.get(100)?.map((b) => b.id)).toEqual([2, 1]);
  });

  it("returns an empty map for no bookings", () => {
    expect(pendingByMatter([]).size).toBe(0);
  });
});

describe("ordering matters", () => {
  it("puts whoever is waiting on the lawyer first, however recent the others are", () => {
    const waiting = matter({ id: 1, awaiting_confirmation: 1, last_consultation: "2026-01-01T00:00:00Z" });
    const busy = matter({ id: 2, awaiting_confirmation: 0, next_consultation: "2026-12-01T00:00:00Z" });
    expect([busy, waiting].sort(byRecentActivity).map((m) => m.id)).toEqual([1, 2]);
  });

  it("orders the rest by their most recent or upcoming activity", () => {
    const old = matter({ id: 1, last_consultation: "2026-03-01T00:00:00Z" });
    const upcoming = matter({ id: 2, next_consultation: "2026-11-01T00:00:00Z" });
    const recent = matter({ id: 3, last_consultation: "2026-09-10T00:00:00Z" });
    expect([old, upcoming, recent].sort(byRecentActivity).map((m) => m.id)).toEqual([2, 3, 1]);
  });

  it("treats an unparseable timestamp as never rather than letting NaN poison the sort", () => {
    const broken = matter({ id: 1, last_consultation: "not-a-date" });
    const real = matter({ id: 2, last_consultation: "2026-09-10T00:00:00Z" });
    expect([broken, real].sort(byRecentActivity).map((m) => m.id)).toEqual([2, 1]);
  });

  it("does not reorder matters with no activity at all", () => {
    const a = matter({ id: 1 });
    const b = matter({ id: 2 });
    expect([a, b].sort(byRecentActivity).map((m) => m.id)).toEqual([1, 2]);
  });
});
