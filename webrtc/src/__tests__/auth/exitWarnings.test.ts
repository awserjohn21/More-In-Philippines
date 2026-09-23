import { documentExitWarning } from "../../components/Video/exitWarnings";

describe("warning a leaver about the room's documents", () => {
  describe("the lawyer who owns the room", () => {
    // They used to be told nothing, on the reasoning that the room and its files were theirs
    // for as long as the room existed. Ending the session now erases every document in it, so
    // silence would mean losing the one person who can save all of them.
    const warning = documentExitWarning({ draftsToSave: 3, lawyerOnly: 0 }, true);

    it("is told to download before the session ends", () => {
      expect(warning).toContain("3 documents");
      expect(warning).toContain("Download them before the session ends");
    });

    it("does not claim the documents are erased, because they are not", () => {
      // The bucket's retention policy refuses a delete until it expires, so access ending and
      // bytes being destroyed are different moments. Telling a lawyer their client's document
      // is gone while it demonstrably is not is the failure this guards.
      expect(warning).not.toMatch(/erased|destroyed|cannot be recovered/i);
      expect(warning).toContain("nobody can open");
    });

    it("reads correctly for a single document", () => {
      const one = documentExitWarning({ draftsToSave: 1, lawyerOnly: 0 }, true);
      expect(one).toContain("1 document.");
      expect(one).toContain("Download it before");
    });

    it("stays silent when the room holds nothing to save", () => {
      expect(documentExitWarning({ draftsToSave: 0, lawyerOnly: 0 }, true)).toBe("");
    });
  });

  it("says nothing when the room holds no documents", () => {
    expect(documentExitWarning({ draftsToSave: 0, lawyerOnly: 0 }, false)).toBe("");
  });

  describe("when the client has documents they can save", () => {
    const warning = documentExitWarning({ draftsToSave: 2, lawyerOnly: 0 }, false);

    it("tells them to download before leaving", () => {
      expect(warning).toContain("2 documents");
      expect(warning).toContain("download");
      expect(warning).toContain("no longer available to anyone");
      expect(warning).not.toMatch(/erased/i);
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

    it("never claims the documents stay with the lawyer, because they do not", () => {
      // The purge takes the lawyer's copy too. The old copy said "stay with your lawyer",
      // which would reassure a client about a document that is about to be destroyed.
      expect(warning).not.toMatch(/stay[s]? with your lawyer/);
      expect(warning).toContain("closed off when the consultation ends");
      expect(warning).toContain("neither you nor");
    });

    it("reads correctly for a single document", () => {
      expect(documentExitWarning({ draftsToSave: 0, lawyerOnly: 1 }, false))
        .toContain("The document shared here is closed off");
    });
  });

  it("prefers the actionable warning when the room holds both kinds", () => {
    const warning = documentExitWarning({ draftsToSave: 1, lawyerOnly: 4 }, false);
    expect(warning).toContain("download it now");
    expect(warning).not.toContain("closed off");
  });

  it("begins with a space so it folds onto an existing confirmation body", () => {
    // confirmExit concatenates rather than stacking a second dialog.
    expect(documentExitWarning({ draftsToSave: 1, lawyerOnly: 0 }, false)).toMatch(/^ /);
    expect(documentExitWarning({ draftsToSave: 1, lawyerOnly: 0 }, true)).toMatch(/^ /);
  });
});
