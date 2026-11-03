/** Sizing of the landing lawyer grid across laptop, 4K and portrait windows. */
import { fitLawyerGrid } from "../../components/Client/Lawyers/LawyerShowcase";

const GAP = 16;
const PADDING = 16;

const WINDOWS: Array<[string, number, number, number]> = [
  ["1366x768", 1366, 768, 3],
  ["1920x1080", 1920, 1080, 3],
  ["3840x2160", 3840, 2160, 4],
  ["1080x1920 portrait", 1080, 1920, 3],
];

describe.each(WINDOWS)("fitLawyerGrid at %s", (_name, width, height, minCols) => {
  const { cols, rows, height: rowH } = fitLawyerGrid(width, height, minCols);
  const cardW = (width - (cols - 1) * GAP) / cols;

  it("leaves no strip under the last row", () => {
    const used = rows * rowH + (rows - 1) * GAP;
    const available = height - PADDING;
    expect(used).toBeLessThanOrEqual(available);
    expect(available - used).toBeLessThan(rows + 1);
  });

  it("never stretches a card past 1.3 x its width or 480px wide", () => {
    expect(rowH).toBeLessThanOrEqual(Math.ceil(cardW * 1.3));
    expect(cardW).toBeLessThanOrEqual(480);
  });

  it("keeps at least two rows when they fit", () => {
    expect(rows).toBeGreaterThanOrEqual(2);
  });
});

it("falls to one row only when the area is shorter than two minimum rows", () => {
  expect(fitLawyerGrid(1366, 2 * 180 + GAP - 1, 3).rows).toBe(1);
});
