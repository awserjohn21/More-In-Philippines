/**
 * Which renderer a stored file goes to when it is put on the stage.
 *
 * Kept apart from the component because the choice hinges on data we do not control: uploads
 * routinely carry no MIME type, or `application/octet-stream`, so the filename has to be
 * believed when the type says nothing useful. That is a rule worth asserting directly.
 */
export type PresentLane = "image" | "docx" | "embed";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export function resolvePresentLane(mimeType: string | undefined, title: string): PresentLane {
  const mime = (mimeType ?? "").toLowerCase();
  if (mime.startsWith("image/")) return "image";
  if (mime === DOCX_MIME) return "docx";
  // A `.docx` uploaded as octet-stream is still a `.docx`, and the embed lane can only offer it
  // as a download. Trust the extension where the type declined to say anything.
  if (!mime || mime === "application/octet-stream") {
    if (/\.docx$/i.test(title.trim())) return "docx";
  }
  // PDFs above all, plus anything the browser may know how to display.
  return "embed";
}
