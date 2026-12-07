import { PAGE, CONTENT_WIDTH, createPaginatedDoc, type PdfDocLike } from "../Utils/deltaToPdf";
import { downloadBlob } from "../Utils/downloadFile";
import { EMPTY_DECLARATION, GROUND_LABELS, type DeclarationDraft } from "./declarationForm";

/**
 * Annex "B" — Qualified Beneficiary Declaration, as a printable instrument.
 *
 * The in-app form captures the *substance*; this produces the *document*. §6 is a signature
 * and §7 a notary's jurat, and neither can be executed in a web form — so the answers are
 * typed once, printed filled in, and only the signing is done by hand. The same reasoning as
 * Annex B-1: everything the app knows is pre-filled, and what requires a pen is a ruled blank.
 *
 * This is deliberately NOT a decision that an in-app declaration replaces the notarised
 * instrument. It sidesteps that question: what comes out of here is the paper form, already
 * filled, so whatever notarisation turns out to be required can still happen to it.
 *
 * §7 reproduces the form's own conditional — "not required if this form is executed outside
 * of the Philippines" — rather than deciding for the signer.
 */

const LINE = 6;
const SECTION_GAP = 4;

function wrap(doc: PdfDocLike, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (doc.getTextWidth(candidate) > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  return line ? [...lines, line] : lines;
}

/** Answered value, or a ruled blank — the printed form's own "put N/A if not applicable". */
const shown = (value: string, blanks = 30) =>
  value && value.trim() ? value.trim() : "_".repeat(blanks);

export function renderAnnexB(doc: PdfDocLike, form: DeclarationDraft): PdfDocLike {
  const { margin } = PAGE;
  const cursor = createPaginatedDoc(doc);

  const write = (text: string, opts: { bold?: boolean; italic?: boolean; size?: number; indent?: number } = {}) => {
    doc.setFont("times", opts.bold ? "bold" : opts.italic ? "italic" : "normal");
    doc.setFontSize(opts.size ?? 11);
    const indent = opts.indent ?? 0;
    for (const line of wrap(doc, text, CONTENT_WIDTH - indent)) {
      cursor.ensureRoom(LINE);
      doc.text(line, margin + indent, cursor.y);
      cursor.advance(LINE);
    }
  };

  const field = (label: string, value: string) => write(`${label}: ${shown(value)}`, { indent: 6 });

  const section = (n: number, title: string) => {
    cursor.advance(SECTION_GAP);
    cursor.ensureRoom(LINE * 2);
    write(`${n}. ${title}`, { bold: true });
  };

  write('Annex "B" - ULAS Rules Manual', { bold: true, size: 9 });
  cursor.advance(SECTION_GAP);
  write("REPUBLIC OF THE PHILIPPINES", { bold: true });
  write(`${shown(form.city, 24)} CITY ) ss.`);
  cursor.advance(SECTION_GAP);
  write("QUALIFIED BENEFICIARY DECLARATION", { bold: true, size: 13 });
  cursor.advance(SECTION_GAP);

  // The opening paragraph is the declaration itself — the numbered table below is its detail.
  write(
    `I, ${shown(form.full_name)}, of legal age, Filipino, with residence in ` +
    `${shown(form.residence)}, hereby declare the following to be true and correct:`,
  );

  section(1, "Personal Details");
  field("Full Name", form.full_name);
  field("Contact No.", form.contact_number);
  field("Source/s of Income", form.sources_of_income);
  field("Name of employer, if any", form.employer_name);
  field("Position in Employment", form.position_in_employment);
  field("Combined Monthly Family Income", form.combined_monthly_family_income);
  write('"Family" includes the parents, sibling/s, spouse, and child/children of the applicant.', {
    italic: true, size: 9, indent: 6,
  });

  section(2, "Brief Description of the Legal Aid Services Sought");
  write(shown(form.legal_aid_services_sought, 60), { indent: 6 });

  section(3, "Grounds Applied for as a Qualified Beneficiary");
  write("I am applying as a Qualified Beneficiary under the ULAS Rules based on the ground/s that", { indent: 6 });
  for (const ground of GROUND_LABELS) {
    // [X] / [ ] rather than only listing what was ticked: an unticked ground is a declined
    // one, and on a declaration the difference from "never asked" is the point.
    write(`${form.grounds[ground.key] ? "[X]" : "[ ]"} ${ground.en}`, { indent: 6 });
  }

  section(4, "Explanation of Applicable Ground");
  write(shown(form.explanation_of_applicable_ground, 60), { indent: 6 });

  section(5, "Supporting Documents Presented, if any");
  if (form.supporting_documents.length === 0) {
    write("_".repeat(60), { indent: 6 });
  } else {
    form.supporting_documents.forEach((entry, i) => write(`${i + 1}. ${entry}`, { indent: 6 }));
  }

  // §6/§7 are the reason this document is printed at all — blanks, never pre-filled.
  section(6, "Date of Execution");
  field("I have signed this form on this date of", "");
  field("Signature", "");
  field("Full Name", form.full_name);

  section(7, "Jurat (to be accomplished by the notary public)");
  write("This is not required if this form is executed outside of the Philippines.", {
    italic: true, size: 9, indent: 6,
  });
  write(
    `Subscribed and sworn to before me on ${"_".repeat(20)}, in ${"_".repeat(16)} City, ` +
    `affiant exhibiting to me the following competent proof of identity: ${"_".repeat(20)}.`,
    { indent: 6 },
  );
  cursor.advance(LINE * 2);
  write("NOTARY PUBLIC", { bold: true, indent: 6 });
  cursor.advance(LINE);
  for (const label of ["Doc. No.", "Page No.", "Book No.", "Series of"]) {
    write(`${label} ${"_".repeat(12)}`, { indent: 6 });
  }

  return doc;
}

export function annexBFileName(fullName: string): string {
  const safe = fullName.trim().replace(/[/\\?%*:|"<>]/g, "-").slice(0, 60);
  return `Qualified-Beneficiary-Declaration${safe ? `-${safe}` : ""}.pdf`;
}

/**
 * The declaration as the paper instrument, pre-filled from what was submitted.
 *
 * §6 is a signature and §7 a notary's jurat — neither can be executed in a web form. Rather
 * than deciding whether an in-app declaration stands in for the notarised one, this hands
 * back the form already filled, so whatever notarisation turns out to be required can still
 * happen to it. Only the signing is left in pen.
 *
 * `EMPTY_DECLARATION` as the base so a submission made before a field existed still renders
 * every row, as a blank rather than as a gap.
 */
export async function downloadDeclaration(formData: unknown): Promise<void> {
  const draft = { ...EMPTY_DECLARATION, ...(formData as Partial<DeclarationDraft> ?? {}) };
  // Loaded on demand: pdfDocument is the only module that pulls in jspdf, which is ESM and
  // large, and this page must not carry it just to render a list.
  const { createPdfDoc, pdfToBlob } = await import("../Utils/pdfDocument");
  const doc = renderAnnexB(createPdfDoc(), draft);
  downloadBlob(pdfToBlob(doc), annexBFileName(draft.full_name));
}
