import { renderAnnexB, annexBFileName } from "../../components/Screening/annexB";
import { EMPTY_DECLARATION, type DeclarationDraft } from "../../components/Screening/declarationForm";
import type { PdfDocLike } from "../../components/Utils/deltaToPdf";

/** Records emitted text so the instrument's wording is assertable without loading jspdf. */
function recordingDoc() {
  const lines: string[] = [];
  const doc: PdfDocLike = {
    setFont: () => {},
    setFontSize: () => {},
    getTextWidth: (t: string) => t.length * 1.6,
    text: (t: string) => { lines.push(t); },
    textWithLink: (t: string) => { lines.push(t); },
    line: () => {},
    addPage: () => {},
    setTextColor: () => {},
    setDrawColor: () => {},
  };
  return { doc, joined: () => lines.join(" ") };
}

const filled = (over: Partial<DeclarationDraft> = {}): DeclarationDraft => ({
  ...EMPTY_DECLARATION,
  city: "Quezon",
  full_name: "Juan Dela Cruz",
  residence: "12 Mabini St",
  contact_number: "0917 000 0000",
  sources_of_income: "Sari-sari store",
  combined_monthly_family_income: "PHP 9,000",
  legal_aid_services_sought: "Assistance with a land dispute",
  explanation_of_applicable_ground: "Income supports five dependants",
  ...over,
  grounds: { ...EMPTY_DECLARATION.grounds, ...(over.grounds ?? {}) },
});

describe("Annex B printable declaration", () => {
  it("carries the declaration's own opening, with the declarant filled in", () => {
    const { doc, joined } = recordingDoc();
    renderAnnexB(doc, filled());
    expect(joined()).toContain("QUALIFIED BENEFICIARY DECLARATION");
    expect(joined()).toContain("Juan Dela Cruz");
    expect(joined()).toContain("of legal age, Filipino, with residence in");
  });

  it("marks declined grounds as unticked rather than omitting them", () => {
    const { doc, joined } = recordingDoc();
    renderAnnexB(doc, filled({
      grounds: { ...EMPTY_DECLARATION.grounds, no_sufficient_money_or_property: true },
    }));
    // The distinction between a ground declined and one never asked is the whole point of
    // recording all four — it has to survive onto the paper too.
    expect(joined()).toContain("[X] I have no money or property");
    expect(joined()).toContain("[ ] I have no sufficient means");
  });

  it("leaves the signature and the date of execution blank", () => {
    const { doc, joined } = recordingDoc();
    renderAnnexB(doc, filled());
    expect(joined()).toMatch(/Signature: _+/);
    expect(joined()).toMatch(/I have signed this form on this date of: _+/);
  });

  it("reproduces the jurat with its own conditional, and the notary registry lines", () => {
    const { doc, joined } = recordingDoc();
    renderAnnexB(doc, filled());
    expect(joined()).toContain("This is not required if this form is executed outside of the Philippines.");
    expect(joined()).toContain("NOTARY PUBLIC");
    for (const label of ["Doc. No.", "Page No.", "Book No.", "Series of"]) {
      expect(joined()).toContain(label);
    }
  });

  it("renders every section as a blank when nothing was answered", () => {
    const { doc, joined } = recordingDoc();
    renderAnnexB(doc, EMPTY_DECLARATION);
    // A submission predating a field must still print its row, as a blank to complete in pen
    // rather than as a missing line nobody notices.
    expect(joined()).toContain("Contact No.");
    expect(joined()).toContain("Supporting Documents Presented, if any");
    expect(joined()).toMatch(/_{10,}/);
  });

  it("names the file after the declarant, with hostile characters dropped", () => {
    expect(annexBFileName("Juan Dela Cruz")).toBe("Qualified-Beneficiary-Declaration-Juan Dela Cruz.pdf");
    expect(annexBFileName("a/b:c")).toBe("Qualified-Beneficiary-Declaration-a-b-c.pdf");
    expect(annexBFileName("")).toBe("Qualified-Beneficiary-Declaration.pdf");
  });
});
