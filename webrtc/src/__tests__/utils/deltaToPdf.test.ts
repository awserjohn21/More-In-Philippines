/**
 * Pure-layout tests. `deltaToPdf` imports nothing at runtime, so this suite loads no jspdf,
 * makes no network or filesystem calls, and uses only literal strings as content.
 */
import Delta from "quill-delta";

import {
  deltaToBlocks,
  renderDeltaToPdf,
  MAX_Y,
  PAGE,
  type PdfDocLike,
} from "../../components/Utils/deltaToPdf";

/** Records calls instead of drawing. 2mm per character makes wrapping deterministic. */
function recorder() {
  const texts: { text: string; x: number; y: number }[] = [];
  const fonts: string[] = [];
  let pages = 1;
  const doc: PdfDocLike = {
    setFont: (family, style) => { fonts.push(`${family}:${style ?? "normal"}`); },
    setFontSize: () => {},
    getTextWidth: (t: string) => t.length * 2,
    text: (text, x, y) => { texts.push({ text, x, y }); },
    textWithLink: (text, x, y) => { texts.push({ text, x, y }); },
    line: () => {},
    addPage: () => { pages += 1; },
    setTextColor: () => {},
    setDrawColor: () => {},
  };
  return { doc, texts, fonts, get pages() { return pages; } };
}

describe("deltaToBlocks", () => {
  it("reads block formats off the newline and inline formats off the run", () => {
    const blocks = deltaToBlocks(new Delta([
      { insert: "Heading" },
      { insert: "\n", attributes: { header: 1 } },
      { insert: "plain and " },
      { insert: "bold", attributes: { bold: true } },
      { insert: "\n" },
    ]));

    expect(blocks).toHaveLength(2);
    expect(blocks[0].header).toBe(1);
    expect(blocks[1].header).toBeUndefined();
    expect(blocks[1].runs.map((r) => [r.text, r.bold])).toEqual([
      ["plain and ", false],
      ["bold", true],
    ]);
  });

  it("splits one insert containing several newlines, keeping the blank ones", () => {
    const blocks = deltaToBlocks(new Delta([{ insert: "a\n\n\nb\n" }]));

    expect(blocks.map((b) => b.runs.map((r) => r.text).join(""))).toEqual(["a", "", "", "b"]);
  });

  it("drops an embed rather than throwing on its object insert", () => {
    const blocks = deltaToBlocks(new Delta([
      { insert: "before " },
      { insert: { image: "x" } },
      { insert: "after\n" },
    ]));

    expect(blocks).toHaveLength(1);
    expect(blocks[0].runs.map((r) => r.text)).toEqual(["before ", "after"]);
  });

  it("carries list, indent, blockquote and code-block through", () => {
    const blocks = deltaToBlocks(new Delta([
      { insert: "one" }, { insert: "\n", attributes: { list: "ordered" } },
      { insert: "nested" }, { insert: "\n", attributes: { list: "bullet", indent: 1 } },
      { insert: "quoted" }, { insert: "\n", attributes: { blockquote: true } },
      { insert: "code" }, { insert: "\n", attributes: { "code-block": true } },
    ]));

    expect(blocks[0].list).toBe("ordered");
    expect(blocks[1]).toMatchObject({ list: "bullet", indent: 1 });
    expect(blocks[2].blockquote).toBe(true);
    expect(blocks[3].codeBlock).toBe(true);
  });
});

describe("renderDeltaToPdf", () => {
  it("never draws below the bottom margin, adding pages instead", () => {
    // affidavitGeneration.tsx grows `y` unbounded and silently loses everything past page one.
    const ops = Array.from({ length: 200 }, () => ({ insert: "A paragraph of text.\n" }));
    const rec = recorder();

    renderDeltaToPdf(new Delta(ops), rec.doc);

    expect(rec.pages).toBeGreaterThan(1);
    expect(rec.texts.length).toBeGreaterThan(100);
    expect(rec.texts.filter((t) => t.y > MAX_Y)).toEqual([]);
  });

  it("wraps a long paragraph instead of running off the right edge", () => {
    const rec = recorder();

    renderDeltaToPdf(new Delta([{ insert: `${"word ".repeat(60)}\n` }]), rec.doc);

    expect(new Set(rec.texts.map((t) => t.y)).size).toBeGreaterThan(1);
    expect(rec.texts.every((t) => t.x < PAGE.width - PAGE.margin)).toBe(true);
  });

  it("numbers an ordered list and restarts it after a plain paragraph", () => {
    const rec = recorder();

    renderDeltaToPdf(new Delta([
      { insert: "a" }, { insert: "\n", attributes: { list: "ordered" } },
      { insert: "b" }, { insert: "\n", attributes: { list: "ordered" } },
      { insert: "interruption" }, { insert: "\n" },
      { insert: "c" }, { insert: "\n", attributes: { list: "ordered" } },
    ]), rec.doc);

    expect(rec.texts.filter((t) => /^\d+\.$/.test(t.text)).map((t) => t.text))
      .toEqual(["1.", "2.", "1."]);
  });

  it("gives bold and italic runs in one paragraph their own fonts", () => {
    const rec = recorder();

    renderDeltaToPdf(new Delta([
      { insert: "normal " },
      { insert: "bold", attributes: { bold: true } },
      { insert: " and " },
      { insert: "italic", attributes: { italic: true } },
      { insert: "\n" },
    ]), rec.doc);

    expect(rec.fonts).toContain("helvetica:bold");
    expect(rec.fonts).toContain("helvetica:italic");
  });

  it("renders the title and author when given", () => {
    const rec = recorder();

    renderDeltaToPdf(new Delta([{ insert: "body\n" }]), rec.doc, {
      title: "Agreement",
      author: "Atty. Reyes",
    });

    expect(rec.texts.map((t) => t.text)).toEqual(
      expect.arrayContaining(["Agreement", "Atty. Reyes"]),
    );
  });
});
