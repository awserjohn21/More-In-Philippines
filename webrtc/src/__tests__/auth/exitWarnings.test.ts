import { documentExitWarning } from "../../components/Video/exitWarnings";

describe("warning a leaver about the room's documents", () => {
  it("says nothing to the lawyer who owns the room", () => {
    // Their access is not scoped to the booking window, so nothing is about to be lost.
    expect(documentExitWarning({ draftsToSave: 3, lawyerOnly: 2 }, true)).toBe("");
  });

  it("says nothing when the room holds no documents", () => {
    expect(documentExitWarning({ draftsToSave: 0, lawyerOnly: 0 }, false)).toBe("");
  });

  describe("when the client has documents they can save", () => {
    const warning = documentExitWarning({ draftsToSave: 2, lawyerOnly: 0 }, false);

    it("tells them to download before leaving", () => {
      expect(warning).toContain("2 documents");
      expect(warning).toContain("download");
      expect(warning).toContain("not available to you after the consultation");
    });

    it("says plainly that a saved copy is not a signed one", () => {
      expect(warning).toContain("unsigned working copy");
    });

    it("reads correctly for a single document", () => {
      const one = documentExitWarning({ draftsToSave: 1, lawyerOnly: 0 }, false);
      expect(one).toContain("1 document here");
      expect(one).toContain("download it now");
      expect(one).not.toContain("documents here");
    });
  });

  describe("when nothing the client can see is theirs to save", () => {
    // The case that would otherwise point them at a disabled download button.
    const warning = documentExitWarning({ draftsToSave: 0, lawyerOnly: 2 }, false);

    it("does not tell them to download anything", () => {
      expect(warning).not.toMatch(/download/i);
    });

    it("says where the documents stay instead", () => {
      expect(warning).toContain("stay with your lawyer");
    });

    it("reads correctly for a single document", () => {
      expect(documentExitWarning({ draftsToSave: 0, lawyerOnly: 1 }, false))
        .toContain("The document shared here stays with your lawyer");
    });
  });

  it("prefers the actionable warning when the room holds both kinds", () => {
    const warning = documentExitWarning({ draftsToSave: 1, lawyerOnly: 4 }, false);
    expect(warning).toContain("download it now");
    expect(warning).not.toContain("stays with your lawyer");
  });

  it("begins with a space so it folds onto an existing confirmation body", () => {
    // confirmExit concatenates rather than stacking a second dialog.
    expect(documentExitWarning({ draftsToSave: 1, lawyerOnly: 0 }, false)).toMatch(/^ /);
  });
});
