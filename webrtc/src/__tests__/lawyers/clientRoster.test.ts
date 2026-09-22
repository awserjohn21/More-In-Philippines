import { summariseClients, byRecentActivity, type LawyerBooking } from "../../components/Admin/Clients/clientRoster";

const NOW = new Date("2026-09-17T12:00:00Z");

const booking = (over: Partial<LawyerBooking>): LawyerBooking => ({
  id: 1,
  client_id: 7,
  client_npub: "npub1client",
  start_time: "2026-09-10T09:00:00Z",
  end_time: "2026-09-10T10:00:00Z",
  status: "completed",
  attorney_confirmed: true,
  ...over,
});

describe("summarising a lawyer's clients from their bookings", () => {
  it("groups by client and counts real consultations", () => {
    const rows = summariseClients([
      booking({ id: 1 }),
      booking({ id: 2, start_time: "2026-09-12T09:00:00Z", end_time: "2026-09-12T10:00:00Z" }),
      booking({ id: 3, client_id: 8, client_npub: "npub1other" }),
    ], NOW);

    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.clientId === 7)?.consultations).toBe(2);
    expect(rows.find((r) => r.clientId === 8)?.consultations).toBe(1);
  });

  it("excludes cancelled and declined from the consultation count", () => {
    const [row] = summariseClients([
      booking({ id: 1, status: "completed" }),
      booking({ id: 2, status: "cancelled" }),
      booking({ id: 3, status: "declined" }),
    ], NOW);
    expect(row.consultations).toBe(1);
  });

  it("splits past and future around now", () => {
    const [row] = summariseClients([
      booking({ id: 1, start_time: "2026-09-01T09:00:00Z", end_time: "2026-09-01T10:00:00Z" }),
      booking({ id: 2, start_time: "2026-09-10T09:00:00Z", end_time: "2026-09-10T10:00:00Z" }),
      booking({ id: 3, status: "booked", start_time: "2026-09-25T09:00:00Z", end_time: "2026-09-25T10:00:00Z" }),
    ], NOW);

    expect(row.since).toBe("2026-09-01T09:00:00.000Z");
    expect(row.lastConsultation).toBe("2026-09-10T10:00:00.000Z");
    expect(row.nextConsultation).toBe("2026-09-25T09:00:00.000Z");
  });

  it("counts bookings the client is waiting on the lawyer for", () => {
    const [row] = summariseClients([
      booking({ id: 1, status: "booked", attorney_confirmed: false }),
      booking({ id: 2, status: "booked", attorney_confirmed: true }),
      booking({ id: 3, status: "completed", attorney_confirmed: false }),
    ], NOW);
    // Only an unconfirmed *booked* slot is outstanding; a finished one is not.
    expect(row.awaitingConfirmation).toBe(1);
  });

  it("skips rows with no client attached", () => {
    // `client_id` is nullable and lawyer-created clientless slots are legal.
    expect(summariseClients([
      booking({ client_id: null }),
      booking({ client_npub: null }),
    ], NOW)).toHaveLength(0);
  });

  it("survives an unparseable timestamp instead of returning NaN dates", () => {
    const [row] = summariseClients([
      booking({ id: 1, start_time: "not a date", end_time: "also not a date" }),
      booking({ id: 2, start_time: "2026-09-10T09:00:00Z", end_time: "2026-09-10T10:00:00Z" }),
    ], NOW);
    expect(row.since).toBe("2026-09-10T09:00:00.000Z");
    expect(row.lastConsultation).toBe("2026-09-10T10:00:00.000Z");
  });

  it("reports nulls rather than dates when nothing qualifies", () => {
    const [row] = summariseClients([booking({ status: "cancelled" })], NOW);
    expect(row.consultations).toBe(0);
    expect(row.lastConsultation).toBeNull();
    expect(row.nextConsultation).toBeNull();
    // `since` covers every booking, cancelled included — it is "when they first came to you".
    expect(row.since).not.toBeNull();
  });
});

describe("ordering the roster", () => {
  const base = { npub: "n", consultations: 0, since: null, lastConsultation: null, nextConsultation: null, pending: [] };

  it("puts anyone awaiting confirmation first", () => {
    const waiting = { ...base, clientId: 1, awaitingConfirmation: 1 };
    const recent = { ...base, clientId: 2, awaitingConfirmation: 0, nextConsultation: "2026-12-01T00:00:00Z" };
    expect([recent, waiting].sort(byRecentActivity)[0].clientId).toBe(1);
  });

  it("otherwise leads with the most recent activity", () => {
    const older = { ...base, clientId: 1, awaitingConfirmation: 0, lastConsultation: "2026-01-01T00:00:00Z" };
    const newer = { ...base, clientId: 2, awaitingConfirmation: 0, lastConsultation: "2026-09-01T00:00:00Z" };
    expect([older, newer].sort(byRecentActivity)[0].clientId).toBe(2);
  });
});
