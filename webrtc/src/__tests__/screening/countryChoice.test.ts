import { applyLocation, countryWithFlag, isCountryMismatch } from "../../components/Utils/countryChoice";

describe("countryWithFlag", () => {
  it("shows the flag before the name, like the app", () => {
    expect(countryWithFlag("JP")).toBe("🇯🇵 Japan");
    expect(countryWithFlag("PH")).toBe("🇵🇭 Philippines");
  });
  it("falls back to the code, or Not set", () => {
    expect(countryWithFlag("XK")).toBe("XK");
    expect(countryWithFlag(null)).toBe("Not set");
  });
});

describe("applyLocation", () => {
  // A location answer used to replace the country the user had picked: a tester in the Philippines
  // pressing "Use my location" turned Japan back into PH with one click.
  it("never replaces a country already picked", () => {
    expect(applyLocation("JP", "in_philippines")).toBe("JP");
    expect(applyLocation("PH", "outside_philippines")).toBe("PH");
  });
  it("fills an empty choice", () => {
    expect(applyLocation(null, "in_philippines")).toBe("PH");
    expect(applyLocation(null, "outside_philippines")).toBeNull();
    expect(applyLocation(null, "not_checked")).toBeNull();
  });
});

describe("isCountryMismatch", () => {
  // The page shows a form for the country it loaded; if the country changed elsewhere since, the
  // server asks for the other form's field.
  it("recognises the server's missing-field answers", () => {
    expect(isCountryMismatch("certificate_key is required")).toBe(true);
    expect(isCountryMismatch("reason is required")).toBe(true);
    expect(isCountryMismatch("lawyer not found")).toBe(false);
  });
});
