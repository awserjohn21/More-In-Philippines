// The Host dashboard's tab title: the sidebar's own label for the open tab, "Application Review"
// for one applicant, and never the applicant's or reporter's name.
import { hostPageTitle } from "../../components/SuperAdmin/hostPageTitle";
import { TAB_META, TAB_ORDER } from "../../components/SuperAdmin/tabCatalog";

describe("hostPageTitle", () => {
  it.each(TAB_ORDER)("names the %s tab by its sidebar label", (key) => {
    expect(hostPageTitle(TAB_META[key].path, true)).toBe(TAB_META[key].label);
  });

  it.each([
    ["/host/lawyers", "Lawyer Onboarding"],
    ["/host/schedule", "Calendar"],
    ["/host/accounts", "Accounts"],
    ["/host/logs", "Server Logs"],
    ["/host/permissions", "Tab Permissions"],
    ["/host/badge", "My Badge"],
    ["/host/github-config", "GitHub Integration"],
    ["/host/branding", "Branding"],
  ])("%s is %s", (path, title) => {
    expect(hostPageTitle(path, true)).toBe(title);
  });

  it("tolerates a trailing slash", () => {
    expect(hostPageTitle("/host/logs/", true)).toBe("Server Logs");
  });

  it("names one applicant's review without the applicant", () => {
    expect(hostPageTitle("/host/lawyers/npub1abcdefghijklmnop", true)).toBe("Application Review");
  });

  it("is not fooled by an npub that starts like the lost-keys segment", () => {
    expect(hostPageTitle("/host/lawyers/lost-keysnpub1xyz", true)).toBe("Application Review");
  });

  it("names the lost-key list", () => {
    expect(hostPageTitle("/host/lawyers/lost-keys", true)).toBe("Lost-Key Reports");
  });

  it("names one lost-key report by its number only", () => {
    expect(hostPageTitle("/host/lawyers/lost-keys/12", true)).toBe("Lost-Key Report #12");
  });

  it("says the tab is not available when the account isn't granted it", () => {
    expect(hostPageTitle("/host/accounts", false)).toBe("Tab not available");
    expect(hostPageTitle("/host/lawyers/lost-keys/12", false)).toBe("Tab not available");
  });

  it("has no title for a path outside the dashboard", () => {
    expect(hostPageTitle("/somewhere/else", true)).toBeNull();
  });
});
