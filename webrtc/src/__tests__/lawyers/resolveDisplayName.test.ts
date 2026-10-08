import { resolveDisplayName } from "../../components/Utils/NostrUtilsGlobal";

/**
 * The lawyer list showed a raw npub for every extension-signed profile because it checked
 * only `displayName`, which `publishMetadataExtension` never writes.
 */
describe("resolveDisplayName", () => {
  it("reads an extension-signed profile, which has no displayName", () => {
    expect(resolveDisplayName({ display_name: "Atty. Reyes", DisplayName: "Atty. Reyes" }))
      .toBe("Atty. Reyes");
  });

  it("reads an nsec-signed profile", () => {
    expect(resolveDisplayName({ displayName: "Atty. Cruz", display_name: "Atty. Cruz" }))
      .toBe("Atty. Cruz");
  });

  it("falls back to name when no display name was set", () => {
    expect(resolveDisplayName({ name: "jreyes" })).toBe("jreyes");
  });

  it("treats blank and whitespace as absent, so the caller falls through to the npub", () => {
    expect(resolveDisplayName({ display_name: "   ", name: "" })).toBeUndefined();
  });

  it("trims, since a trailing newline in a profile would render as a gap", () => {
    expect(resolveDisplayName({ display_name: " Atty. Santos\n" })).toBe("Atty. Santos");
  });

  it("handles a missing profile", () => {
    expect(resolveDisplayName(null)).toBeUndefined();
    expect(resolveDisplayName(undefined)).toBeUndefined();
  });
});
