import { androidAppUrl } from "../../config/androidApp";

/**
 * Drive's download address shows a visitor signed in to Google its "Download anyway" page,
 * whatever the link does. The Drive API serves the file to everyone, but needs an API key; until
 * one is set the button must keep the address that works for signed-out visitors.
 */
describe("androidAppUrl", () => {
  const id = "1-hJ93W9cxLfCUUtr_pvjKzGPkeUHUakT";

  it("uses Drive's direct download address without an API key", () => {
    expect(androidAppUrl(id, "")).toBe(
      `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`,
    );
  });

  it("uses the Drive API, which skips Google's confirmation page, once a key is set", () => {
    expect(androidAppUrl(id, "AIzaTestKey")).toBe(
      `https://www.googleapis.com/drive/v3/files/${id}?alt=media&key=AIzaTestKey`,
    );
  });

  it("ignores a key that is only spaces", () => {
    expect(androidAppUrl(id, "  ")).toContain("drive.usercontent.google.com");
  });
});
