import { jsPDF } from "jspdf";

import type { PdfDocLike } from "./deltaToPdf";

/** The only module that loads jspdf, so `deltaToPdf` and its tests stay free of it. */
export function createPdfDoc(): PdfDocLike {
  return new jsPDF({ unit: "mm", format: "a4" }) as unknown as PdfDocLike;
}

export function pdfToBlob(doc: PdfDocLike): Blob {
  return (doc as unknown as jsPDF).output("blob");
}
