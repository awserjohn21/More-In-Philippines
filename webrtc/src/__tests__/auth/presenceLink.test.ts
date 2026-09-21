import { presenceLinkNotice, stateAfterDrop } from "../../components/Video/presenceLink";

describe("telling someone their connection dropped", () => {
  it("says nothing while the socket is up", () => {
    expect(presenceLinkNotice("online")).toBeNull();
  });

  describe("while it is recovering on its own", () => {
    it.each(["reconnecting", "offline"] as const)("offers no retry button for %s", (state) => {
      // Nothing for the user to do, and a button that duplicates the automatic retry only
      // invites them to mash it.
      expect(presenceLinkNotice(state)?.showRetry).toBe(false);
    });

    it("reassures them they are still in the consultation", () => {
      expect(presenceLinkNotice("reconnecting")?.message).toContain("still in the consultation");
    });

    it("tells an offline user it will resume by itself", () => {
      const notice = presenceLinkNotice("offline");
      expect(notice?.message).toContain("offline");
      expect(notice?.message).toContain("resume on its own");
    });

    it("stays a warning rather than an error", () => {
      expect(presenceLinkNotice("reconnecting")?.severity).toBe("warning");
      expect(presenceLinkNotice("offline")?.severity).toBe("warning");
    });
  });

  describe("once the retries are exhausted", () => {
    const notice = presenceLinkNotice("lost");

    it("escalates and hands the user the controls", () => {
      expect(notice?.severity).toBe("error");
      expect(notice?.showRetry).toBe(true);
    });

    it("says what to do", () => {
      expect(notice?.message).toContain("Check your connection");
    });
  });
});

describe("classifying a drop", () => {
  // Telling someone to wait for a reconnection that cannot happen is the failure worth
  // avoiding: with no network there is nothing to reconnect to.
  it("calls it offline when the browser reports no network", () => {
    expect(stateAfterDrop(false)).toBe("offline");
  });

  it("calls it reconnecting when the network is up and the socket is not", () => {
    expect(stateAfterDrop(true)).toBe("reconnecting");
  });
});
