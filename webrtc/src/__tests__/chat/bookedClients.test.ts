/**
 * The lawyer's "My clients" list on the Chat page: who appears (a booking the lawyer verified,
 * past or upcoming) and in what order.
 */
import { bookedClients } from "../../components/Admin/Messages/bookedClients";
import type { LawyerBooking } from "../../components/Admin/Clients/clientRoster";

const NOW = Date.parse("2026-11-12T12:00:00Z");
let nextId = 1;

function booking(overrides: Partial<LawyerBooking>): LawyerBooking {
  return {
    id: nextId++,
    client_id: 1,
    client_npub: "npub1a",
    matter_id: 10,
    start_time: "2026-11-20T10:00:00Z",
    end_time: "2026-11-20T11:00:00Z",
    status: "booked",
    attorney_confirmed: true,
    ...overrides,
  };
}

describe("bookedClients", () => {
  it("leaves out bookings the lawyer has not verified, other statuses and rows with no client", () => {
    const rows = [
      booking({ client_npub: "npub1pending", attorney_confirmed: false }),
      booking({ client_npub: "npub1cancelled", status: "available" }),
      booking({ client_npub: null }),
      booking({ client_npub: "npub1ok" }),
    ];
    expect(bookedClients(rows, NOW).map((c) => c.npub)).toEqual(["npub1ok"]);
  });

  it("lists a client once, with their next and last session and how many were confirmed", () => {
    const rows = [
      booking({ start_time: "2026-11-02T09:00:00Z", end_time: "2026-11-02T10:00:00Z", matter_id: 10 }),
      booking({ start_time: "2026-11-14T10:00:00Z", end_time: "2026-11-14T11:00:00Z", matter_id: 11 }),
      booking({ start_time: "2026-11-30T10:00:00Z", end_time: "2026-11-30T11:00:00Z", matter_id: 11 }),
      booking({ start_time: "2026-11-10T10:00:00Z", end_time: "2026-11-10T11:00:00Z", attorney_confirmed: false }),
    ];
    expect(bookedClients(rows, NOW)).toEqual([
      {
        npub: "npub1a",
        nextSession: "2026-11-14T10:00:00Z",
        lastSession: "2026-11-02T10:00:00Z",
        confirmedSessions: 3,
        matterId: 11,
      },
    ]);
  });

  it("puts clients with a session ahead first, soonest first, then the most recently seen", () => {
    const rows = [
      booking({ client_npub: "npub1old", start_time: "2026-10-01T09:00:00Z", end_time: "2026-10-01T10:00:00Z" }),
      booking({ client_npub: "npub1later", start_time: "2026-11-25T09:00:00Z", end_time: "2026-11-25T10:00:00Z" }),
      booking({ client_npub: "npub1recent", start_time: "2026-11-05T09:00:00Z", end_time: "2026-11-05T10:00:00Z" }),
      booking({ client_npub: "npub1soon", start_time: "2026-11-13T09:00:00Z", end_time: "2026-11-13T10:00:00Z" }),
    ];
    expect(bookedClients(rows, NOW).map((c) => c.npub)).toEqual([
      "npub1soon",
      "npub1later",
      "npub1recent",
      "npub1old",
    ]);
  });

  it("counts a session still in progress as ahead, not past", () => {
    const rows = [booking({ start_time: "2026-11-12T11:30:00Z", end_time: "2026-11-12T12:30:00Z" })];
    const [client] = bookedClients(rows, NOW);
    expect(client.nextSession).toBe("2026-11-12T11:30:00Z");
    expect(client.lastSession).toBeNull();
  });

  it("survives a response that is not a list", () => {
    expect(bookedClients({} as unknown as LawyerBooking[], NOW)).toEqual([]);
  });
});
