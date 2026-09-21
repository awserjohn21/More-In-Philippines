import type Delta from "quill-delta";

/**
 * Quill Delta -> PDF with real, selectable text.
 *
 * Not html2canvas: a rasterized legal document can't be searched, quoted or zoomed.
 *
 * Deliberately imports nothing at runtime. jsPDF is constructed by the caller and passed in
 * as `PdfDocLike`, so this module — and its tests — never load that ESM-only package.
 * `pdfDocument.ts` is the only file that does.
 */

export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  code?: boolean;
  link?: string;
}

export interface Block {
  runs: Run[];
  header?: number;
  list?: "ordered" | "bullet";
  indent?: number;
  blockquote?: boolean;
  codeBlock?: boolean;
}

type Attrs = Record<string, unknown> | undefined;

const inlineOf = (a: Attrs): Omit<Run, "text"> => ({
  bold: a?.bold === true,
  italic: a?.italic === true,
  underline: a?.underline === true,
  code: a?.code === true,
  link: typeof a?.link === "string" ? a.link : undefined,
});

/**
 * Splits a Delta into blocks. Block formats live on the newline character, inline formats on
 * the text run — the two key sets are disjoint, so both are read off the same attributes.
 *
 * Exported separately from the drawing so it can be tested without jsPDF.
 */
export function deltaToBlocks(delta: Delta): Block[] {
  const blocks: Block[] = [];
  let runs: Run[] = [];

  const flush = (a: Attrs) => {
    blocks.push({
      runs,
      header: typeof a?.header === "number" ? a.header : undefined,
      list: a?.list === "ordered" || a?.list === "bullet" ? a.list : undefined,
      indent: typeof a?.indent === "number" ? a.indent : undefined,
      blockquote: a?.blockquote === true,
      codeBlock: a?.["code-block"] === true || a?.["code-block"] === "plain",
    });
    runs = [];
  };

  for (const op of delta.ops ?? []) {
    // Embeds (images, formulas) have an object insert; `.length` on one is undefined and
    // would poison the layout, so they are dropped rather than guessed at.
    if (typeof op.insert !== "string") continue;

    const parts = op.insert.split("\n");
    parts.forEach((part, i) => {
      if (part) runs.push({ text: part, ...inlineOf(op.attributes) });
      if (i < parts.length - 1) flush(op.attributes);
    });
  }

  if (runs.length) flush(undefined);
  return blocks;
}

/** Structural subset of jsPDF this renderer uses, so tests can pass a recorder instead. */
export interface PdfDocLike {
  setFont(family: string, style?: string): void;
  setFontSize(size: number): void;
  getTextWidth(text: string): number;
  text(text: string, x: number, y: number): void;
  textWithLink(text: string, x: number, y: number, opts: { url: string }): void;
  line(x1: number, y1: number, x2: number, y2: number): void;
  addPage(): void;
  setTextColor(r: number, g?: number, b?: number): void;
  setDrawColor(r: number, g?: number, b?: number): void;
}

export const PAGE = { width: 210, height: 297, margin: 20 } as const;
export const CONTENT_WIDTH = PAGE.width - PAGE.margin * 2;
export const MAX_Y = PAGE.height - PAGE.margin;

/**
 * Cursor with the page break built in. Every emission goes through `ensureRoom` — the
 * affidavit generator grows `y` unbounded instead, so anything past page one is lost.
 */
export function createPaginatedDoc(doc: PdfDocLike) {
  let y = PAGE.margin;
  return {
    get y() { return y; },
    advance(h: number) { y += h; },
    ensureRoom(h: number) {
      if (y + h > MAX_Y) {
        doc.addPage();
        y = PAGE.margin;
      }
    },
  };
}

const blockFont = (b: Block): { size: number; family: string; bold: boolean } => {
  if (b.header === 1) return { size: 16, family: "helvetica", bold: true };
  if (b.header === 2) return { size: 13.5, family: "helvetica", bold: true };
  if (b.header && b.header >= 3) return { size: 12, family: "helvetica", bold: true };
  if (b.codeBlock) return { size: 10, family: "courier", bold: false };
  return { size: 11, family: "helvetica", bold: false };
};

export interface RenderOptions {
  title?: string;
  author?: string;
}

/** `doc` comes from `pdfDocument.ts` in the app, or a recorder in tests. */
export function renderDeltaToPdf(delta: Delta, doc: PdfDocLike, opts: RenderOptions = {}): PdfDocLike {
  const cursor = createPaginatedDoc(doc);
  const blocks = deltaToBlocks(delta);

  if (opts.title) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    cursor.ensureRoom(8);
    doc.text(opts.title, PAGE.margin, cursor.y);
    cursor.advance(8);
  }
  if (opts.author) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(120, 120, 120);
    cursor.ensureRoom(6);
    doc.text(opts.author, PAGE.margin, cursor.y);
    doc.setTextColor(0, 0, 0);
    cursor.advance(8);
  }

  let ordinal = 0;

  for (const block of blocks) {
    const font = blockFont(block);
    const lineH = font.size * 0.5;
    doc.setFontSize(font.size);

    // Ordered numbering restarts once a non-list block interrupts the run.
    if (block.list === "ordered") ordinal += 1;
    else ordinal = 0;

    const depth = Math.min(block.indent ?? 0, 2);
    const indent = (block.list || block.blockquote ? 8 : 0) + depth * 6;
    const left = PAGE.margin + indent;
    const width = CONTENT_WIDTH - indent;

    if (!block.runs.length) {
      cursor.advance(lineH);
      continue;
    }

    let x = left;
    let atLineStart = true;
    const underlines: { x1: number; x2: number }[] = [];

    const finishLine = () => {
      for (const u of underlines) doc.line(u.x1, cursor.y + 0.8, u.x2, cursor.y + 0.8);
      underlines.length = 0;
      if (block.blockquote) {
        doc.setDrawColor(160, 160, 160);
        doc.line(PAGE.margin + 2, cursor.y - lineH + 1.5, PAGE.margin + 2, cursor.y + 1);
        doc.setDrawColor(0, 0, 0);
      }
    };

    cursor.ensureRoom(lineH);
    cursor.advance(lineH);

    if (block.list) {
      doc.setFont(font.family, "normal");
      const marker = block.list === "ordered" ? `${ordinal}.` : "•";
      doc.text(marker, PAGE.margin + depth * 6, cursor.y);
    }

    for (const run of block.runs) {
      const style = run.bold && (run.italic || block.blockquote)
        ? "bolditalic"
        : run.bold || font.bold
          ? "bold"
          : run.italic || block.blockquote
            ? "italic"
            : "normal";
      doc.setFont(run.code ? "courier" : font.family, style);

      // Split keeping whitespace so word spacing survives; measure per run, because a
      // paragraph mixing fonts has no single width to wrap against.
      for (const token of run.text.split(/(\s+)/)) {
        if (!token) continue;
        const w = doc.getTextWidth(token);
        if (x + w > left + width && !atLineStart && token.trim()) {
          finishLine();
          cursor.ensureRoom(lineH);
          cursor.advance(lineH);
          x = left;
          atLineStart = true;
        }
        if (atLineStart && !token.trim()) continue; // no leading space on a wrapped line

        if (run.link) {
          doc.setTextColor(20, 80, 160);
          doc.textWithLink(token, x, cursor.y, { url: run.link });
          doc.setTextColor(0, 0, 0);
        } else {
          doc.text(token, x, cursor.y);
        }
        if (run.underline) underlines.push({ x1: x, x2: x + w });
        x += w;
        atLineStart = false;
      }
    }

    finishLine();
    cursor.advance(block.header ? 4 : 2);
  }

  return doc;
}
