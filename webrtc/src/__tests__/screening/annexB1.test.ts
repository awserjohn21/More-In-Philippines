import { renderAnnexB1, annexB1FileName } from "../../components/Screening/annexB1";
import type { PdfDocLike } from "../../components/Utils/deltaToPdf";

/**
 * Captures what would be drawn, so the certification's wording can be asserted without
 * loading jspdf — the same split `deltaToPdf` uses to keep its own tests library-free.
 */
function recordingDoc() {
  const lines: string[] = [];
  const doc: PdfDocLike = {
    setFont: () => {},
    setFontSize: () => {},
    // Wide enough that wrapping happens on word count rather than real metrics.
    getTextWidth: (t: string) => t.length * 1.8,
    text: (t: string) => { lines.push(t); },
    textWithLink: (t: string) => { lines.push(t); },
    line: () => {},
    addPage: () => {},
    setTextColor: () => {},
    setDrawColor: () => {},
  };
  return { doc, lines, joined: () => lines.join(" ") };
}

describe("Annex B-1 certification", () => {
  it("names the applicant and the interview date it was given", () => {
    const { doc, joined } = recordingDoc();
    renderAnnexB1(doc, {
      lawyerName: "Atty. Ramos",
      applicantName: "Juan Dela Cruz",
      interviewDate: "16 September 2026",
    });
    expect(joined()).toContain("Juan Dela Cruz");
    expect(joined()).toContain("Atty. Ramos");
    expect(joined()).toContain("16 September 2026");
  });

  it("leaves the Roll Number blank rather than inventing one", () => {
    const { doc, joined } = recordingDoc();
    renderAnnexB1(doc, { lawyerName: "Atty. Ramos", applicantName: "Juan", interviewDate: "today" });
    // The app has no Bar Roll Number to fill in — it is scraped during IBP verification and
    // never persisted — and a number the app supplied would ride on the lawyer's signature.
    expect(joined()).toMatch(/Roll Number _+/);
  });

  it("carries both statutory clauses it certifies", () => {
    const { doc, joined } = recordingDoc();
    renderAnnexB1(doc, { lawyerName: "", applicantName: "", interviewDate: "" });
    expect(joined()).toContain("Section 4(g)");
    expect(joined()).toContain("Section 3, Rule 5");
    expect(joined()).toContain("Section 4(f)");
    expect(joined()).toContain("Section 2, Rule 4");
  });

  it("blanks a field it was given nothing for, so it can be completed in pen", () => {
    const { doc, joined } = recordingDoc();
    renderAnnexB1(doc, { lawyerName: "", applicantName: "", interviewDate: "" });
    expect(joined()).toMatch(/I, _+,/);
  });

  it("names the file after the applicant, with filesystem-hostile characters dropped", () => {
    expect(annexB1FileName("Juan Dela Cruz")).toBe("Annex-B1-Certification-Juan Dela Cruz.pdf");
    expect(annexB1FileName("a/b:c")).toBe("Annex-B1-Certification-a-b-c.pdf");
    expect(annexB1FileName("   ")).toBe("Annex-B1-Certification.pdf");
  });
});
