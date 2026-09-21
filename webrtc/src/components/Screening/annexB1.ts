import { PAGE, CONTENT_WIDTH, type PdfDocLike } from "../Utils/deltaToPdf";

/**
 * Annex "B-1" — Covered Lawyer's Certification, as a printable PDF.
 *
 * This is the lawyer's instrument, not the client's: it certifies that the applicant is a
 * Qualified Beneficiary under Sec. 4(g) of the ULAS Rules / Sec. 3, Rule 5 of the Manual, and
 * that the assistance sought is a Pro Bono Legal Aid Service under Sec. 4(f) / Sec. 2, Rule 4.
 *
 * Generated as a **download to print and sign by hand**, rather than an in-app form. That is
 * what unblocks it: the printed instrument needs the lawyer's Philippine Bar Roll Number, and
 * the app does not have one. It is scraped during IBP verification and written only into an
 * `audit_logs.details` blob — and in practice not even there, since no
 * `auth.lawyer_ibp_verification_checked` row exists on the shared database. A blank line the
 * lawyer completes in pen is both accurate and, on a document they are signing, the honest
 * option: a number this app filled in for them would carry their certification without their
 * having checked it.
 *
 * Everything the app *does* know is pre-filled, so the only pen strokes are the Roll Number,
 * the signature and — if they disagree with it — the date.
 */
export interface AnnexB1Fields {
  /** The certifying lawyer, from their Nostr kind-0 profile. Blank if unresolved. */
  lawyerName: string;
  /** The applicant, from the submitted declaration's `full_name`. */
  applicantName: string;
  /** Interview/assessment date. Defaults to the day the certification is produced. */
  interviewDate: string;
}

const LINE_HEIGHT = 7;

/** Wraps to the content width, since jsPDF's `text` does not break lines itself. */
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
  if (line) lines.push(line);
  return lines;
}

/** A filled value, or an underscored blank of roughly the right width to write on. */
const orBlank = (value: string, blanks = 28) => (value.trim() ? value.trim() : "_".repeat(blanks));

export function renderAnnexB1(doc: PdfDocLike, fields: AnnexB1Fields): PdfDocLike {
  const { margin } = PAGE;
  let y = margin;

  doc.setFont("times", "bold");
  doc.setFontSize(10);
  doc.text('Annex "B-1" - ULAS Rules Manual', margin, y);
  y += LINE_HEIGHT * 2;

  doc.setFontSize(13);
  const title = "COVERED LAWYER'S CERTIFICATION";
  doc.text(title, margin + (CONTENT_WIDTH - doc.getTextWidth(title)) / 2, y);
  y += LINE_HEIGHT * 2;

  // The operative paragraph, verbatim in substance from the printed form. The Roll Number is
  // deliberately a blank — see the note at the top of this file.
  doc.setFont("times", "normal");
  doc.setFontSize(11);
  const body =
    `I, ${orBlank(fields.lawyerName, 34)}, a member of the Philippine Bar with Roll Number ` +
    `${"_".repeat(14)}, hereby certify that on ${orBlank(fields.interviewDate, 20)}, ` +
    `I interviewed ${orBlank(fields.applicantName, 30)} (the "Applicant") and examined the ` +
    `foregoing Applicant's Qualified Beneficiary Declaration and any and all supporting ` +
    `documents attached thereto. Upon personal assessment, I have determined that`;
  for (const line of wrap(doc, body, CONTENT_WIDTH)) {
    doc.text(line, margin, y);
    y += LINE_HEIGHT;
  }
  y += LINE_HEIGHT;

  const clauses = [
    "(a) the Applicant is a Qualified Beneficiary as defined in Section 4(g) of the ULAS Rules and Section 3, Rule 5 of the ULAS Rules Manual; and",
    "(b) the assistance sought by the Applicant constitutes a Pro Bono Legal Aid Service as defined in Section 4(f) of the ULAS Rules and Section 2, Rule 4 of the ULAS Rules Manual.",
  ];
  for (const clause of clauses) {
    for (const line of wrap(doc, clause, CONTENT_WIDTH - 10)) {
      doc.text(line, margin + 10, y);
      y += LINE_HEIGHT;
    }
    y += LINE_HEIGHT / 2;
  }

  y += LINE_HEIGHT;
  doc.text("I confirm the foregoing to be true and correct.", margin, y);

  // Signature block: ruled lines to sign over, labelled beneath, as the paper has them.
  y += LINE_HEIGHT * 4;
  const sigX = margin + CONTENT_WIDTH / 2;
  doc.line(sigX, y, margin + CONTENT_WIDTH, y);
  y += LINE_HEIGHT - 2;
  doc.setFont("times", "italic");
  doc.text("Name", sigX + (CONTENT_WIDTH / 2 - doc.getTextWidth("Name")) / 2, y);

  y += LINE_HEIGHT * 3;
  doc.setFont("times", "normal");
  doc.line(sigX, y, margin + CONTENT_WIDTH, y);
  y += LINE_HEIGHT - 2;
  doc.setFont("times", "italic");
  doc.text("Date", sigX + (CONTENT_WIDTH / 2 - doc.getTextWidth("Date")) / 2, y);

  return doc;
}

/** Filename for the download — the applicant's name is what a lawyer files it under. */
export function annexB1FileName(applicantName: string): string {
  const safe = applicantName.trim().replace(/[/\\?%*:|"<>]/g, "-").slice(0, 60);
  return `Annex-B1-Certification${safe ? `-${safe}` : ""}.pdf`;
}
