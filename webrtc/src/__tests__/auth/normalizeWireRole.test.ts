import { normalizeWireRole } from "../../components/Utils/AuthContext";

// The server is renaming the Host's role "super_admin" -> "host" in stages (migration 081). This helper is
// what lets the browser keep using its frozen context keys while the server's word for the role changes.
describe("normalizeWireRole", () => {
  it("maps the new Host name onto the key the browser already uses", () => {
    expect(normalizeWireRole("host")).toBe("super_admin");
  });

  it("leaves the old Host name alone, so it is a no-op until the server changes", () => {
    expect(normalizeWireRole("super_admin")).toBe("super_admin");
  });

  it("leaves every other role untouched", () => {
    for (const role of ["client", "lawyer", "paralegal", "tech", ""]) {
      expect(normalizeWireRole(role)).toBe(role);
    }
  });
});
