import {
  getConsentChoice,
  setConsentChoice,
  diagnosticsAllowed,
  purgeDiagnosticsStorage,
} from "../../components/Legal/consent";

describe("diagnostics consent", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("treats an unanswered banner as denied", () => {
    // The gap between first paint and someone reading the banner must not count as
    // permission, or collection starts before the question is asked.
    expect(getConsentChoice()).toBeNull();
    expect(diagnosticsAllowed()).toBe(false);
  });

  it("allows diagnostics only on an explicit grant", () => {
    setConsentChoice("granted");
    expect(diagnosticsAllowed()).toBe(true);

    setConsentChoice("denied");
    expect(diagnosticsAllowed()).toBe(false);
  });

  it("ignores a stored value that is not one of the two answers", () => {
    // Hand-edited storage, or a value left by an older build.
    localStorage.setItem("privacy.diagnosticsConsent", "yes");
    expect(getConsentChoice()).toBeNull();
    expect(diagnosticsAllowed()).toBe(false);
  });

  it("deletes diagnostics already collected when consent is refused", () => {
    // Retroactive on purpose: declining should not leave behind what was gathered while
    // the banner was still on screen.
    localStorage.setItem("adVideoStats", "1");
    purgeDiagnosticsStorage();
    expect(localStorage.getItem("adVideoStats")).toBeNull();
  });

  it("survives storage throwing, rather than taking the page down with it", () => {
    // Private windows with site data blocked throw on access. The banner renders at the app
    // root, so an unguarded accessor here would be a white screen.
    const getItem = jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });

    expect(getConsentChoice()).toBeNull();
    expect(diagnosticsAllowed()).toBe(false);
    expect(() => setConsentChoice("granted")).not.toThrow();

    getItem.mockRestore();
    setItem.mockRestore();
  });

  it("announces a change so anything already mounted re-reads it", () => {
    const heard = jest.fn();
    window.addEventListener("ad-consent-changed", heard);
    setConsentChoice("granted");
    expect(heard).toHaveBeenCalled();
    window.removeEventListener("ad-consent-changed", heard);
  });
});
