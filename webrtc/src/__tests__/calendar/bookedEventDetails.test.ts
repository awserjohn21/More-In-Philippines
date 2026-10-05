import {
  bookedEventTitle,
  bookedEventMeta,
  shortNpub,
  type BookedContext,
} from "../../components/Admin/Calendar/bookedEventDetails";

const NPUB = "npub1qqqqqqqqwwwwwwwweeeeeeeerrrrrrrrtttttttt";
const ctx = (over: Partial<BookedContext> = {}): BookedContext => ({
  clientName: null,
  clientNpub: null,
  attorneyConfirmed: null,
  ...over,
});
const valueOf = (rows: { label: string; value: string }[], label: string) =>
  rows.find((r) => r.label === label)?.value;

describe("what a booked slot shows when a lawyer opens it", () => {
  describe("the title", () => {
    it("names the client once their profile resolves", () => {
      expect(bookedEventTitle(ctx({ clientName: "Kim Wexler", clientNpub: NPUB })))
        .toBe("Consultation with Kim Wexler");
    });

    it("falls back to a shortened key while the profile is still loading", () => {
      // The name arrives asynchronously from a relay. Showing the key beats showing nothing,
      // and beats flashing a generic label that then changes under the reader.
      const title = bookedEventTitle(ctx({ clientNpub: NPUB }));
      expect(title).toContain("Consultation with");
      expect(title).toContain("npub1qqqqqqq");
      expect(title).not.toContain(NPUB); // shortened, not the full 60-odd characters
    });

    it("never bottoms out at the bare word 'Event'", () => {
      // The defect this module exists for: the calendar payload has no title on a booked
      // slot, so the old fallback chain ended at "Event" with nothing about the client.
      const title = bookedEventTitle(ctx());
      expect(title).toBe("Client consultation");
      expect(title).not.toBe("Event");
    });
  });

  describe("the detail rows", () => {
    it("says it is a booked consultation, not just 'Booked'", () => {
      expect(valueOf(bookedEventMeta(ctx()), "Type")).toBe("Booked consultation");
    });

    it("carries the full key alongside a resolved name", () => {
      // The title truncates the key; a lawyer chasing a no-show needs the whole thing.
      const rows = bookedEventMeta(ctx({ clientName: "Kim Wexler", clientNpub: NPUB }));
      expect(valueOf(rows, "Client")).toBe("Kim Wexler");
      expect(valueOf(rows, "Client key")).toBe(NPUB);
    });

    it("omits the key row when there is no name to sit beside", () => {
      const rows = bookedEventMeta(ctx({ clientNpub: NPUB }));
      expect(valueOf(rows, "Client")).toBe(NPUB);
      expect(rows.some((r) => r.label === "Client key")).toBe(false);
    });

    it("admits when the client could not be identified", () => {
      expect(valueOf(bookedEventMeta(ctx()), "Client")).toBe("Could not be identified");
    });

    describe("confirmation", () => {
      it("distinguishes unknown from unconfirmed", () => {
        // null means the bookings fetch failed or the row was missing. Reporting that as
        // "not confirmed" would send a lawyer to confirm a booking they already had.
        expect(valueOf(bookedEventMeta(ctx()), "Confirmed")).toBe("Unknown");
      });

      it("confirms when the attorney has", () => {
        expect(valueOf(bookedEventMeta(ctx({ attorneyConfirmed: true })), "Confirmed"))
          .toContain("Yes");
      });

      it("tells them what to do when they have not", () => {
        expect(valueOf(bookedEventMeta(ctx({ attorneyConfirmed: false })), "Confirmed"))
          .toContain("confirm it from your bookings list");
      });
    });

    it("always reports that a booking blocks the slot", () => {
      expect(valueOf(bookedEventMeta(ctx()), "Blocks booking")).toBe("Yes");
    });
  });

  describe("shortening a key", () => {
    it("leaves a short one alone", () => {
      expect(shortNpub("npub1short")).toBe("npub1short");
    });

    it("keeps both ends, which is what makes two keys distinguishable", () => {
      const s = shortNpub(NPUB);
      expect(s.startsWith("npub1qqqqqqq")).toBe(true);
      expect(s.endsWith(NPUB.slice(-6))).toBe(true);
      expect(s.length).toBeLessThan(NPUB.length);
    });
  });
});
