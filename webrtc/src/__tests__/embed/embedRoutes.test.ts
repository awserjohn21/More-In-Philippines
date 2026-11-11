import { EMBED_PATHS, EMBED_PREFIX, EMBED_ROUTES, isEmbedPath, toAppPath } from "../../components/Routes/embedRoutes";

describe("embedRoutes", () => {
  it("uses /app as the prefix", () => {
    expect(EMBED_PREFIX).toBe("/app");
  });

  describe("isEmbedPath", () => {
    it("matches the prefix and anything under it", () => {
      expect(isEmbedPath("/app")).toBe(true);
      expect(isEmbedPath("/app/home")).toBe(true);
      expect(isEmbedPath("/app/admin/bookings/12")).toBe(true);
    });

    it("does not match look-alikes or normal routes", () => {
      expect(isEmbedPath("/application")).toBe(false);
      expect(isEmbedPath("/home")).toBe(false);
      expect(isEmbedPath("/admin/app")).toBe(false);
    });
  });

  describe("toAppPath", () => {
    it("prefixes a mirrored path when the caller is embedded", () => {
      expect(toAppPath("/app/home", "/consultations")).toBe("/app/consultations");
      expect(toAppPath("/app/admin/dashboard", "/admin/bookings/12")).toBe("/app/admin/bookings/12");
      expect(toAppPath("/app/home", "/book/5")).toBe("/app/book/5");
    });

    it("keeps the query string and hash", () => {
      expect(toAppPath("/app/home", "/lawyer/screening?tab=approved#top")).toBe(
        "/app/lawyer/screening?tab=approved#top",
      );
    });

    it("leaves paths that are not mirrored alone", () => {
      expect(toAppPath("/app/home", "/session/abc?role=admin")).toBe("/session/abc?role=admin");
      expect(toAppPath("/app/home", "/login?redirect=%2Fhome")).toBe("/login?redirect=%2Fhome");
      expect(toAppPath("/app/home", "/messages")).toBe("/messages");
    });

    it("does not touch anything when the caller is not embedded", () => {
      expect(toAppPath("/home", "/consultations")).toBe("/consultations");
      expect(toAppPath("/admin/dashboard", "/admin/bookings/12")).toBe("/admin/bookings/12");
    });

    it("never double-prefixes", () => {
      expect(toAppPath("/app/home", "/app/consultations")).toBe("/app/consultations");
    });

    it("leaves relative targets alone", () => {
      expect(toAppPath("/app/home", "consultations")).toBe("consultations");
    });
  });

  // /booking-done was listed with no route, so every full-screen booking ended on a 404.
  it.each(EMBED_PATHS)("mounts %s under the prefix", (path) => {
    const mounted: readonly string[] = Object.values(EMBED_ROUTES).flat();
    expect(mounted).toContain(path.slice(1));
  });
});
