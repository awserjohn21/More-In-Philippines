import { phoneTiles } from "../../components/Video/phoneLayout";

describe("phoneTiles", () => {
  it("shows a lone participant as one full tile", () => {
    expect(phoneTiles(1)).toEqual({ columns: 1, wide: [], pip: false });
  });

  it("fills the stage with the remote and floats self as a PiP for two", () => {
    expect(phoneTiles(2)).toEqual({ columns: 1, wide: [], pip: true });
  });

  it("spans the first of three across both columns", () => {
    expect(phoneTiles(3)).toEqual({ columns: 2, wide: [0], pip: false });
  });

  it("lays four out as a 2x2 grid", () => {
    expect(phoneTiles(4)).toEqual({ columns: 2, wide: [], pip: false });
  });

  it("puts the first of five wide above a 2x2 grid", () => {
    expect(phoneTiles(5)).toEqual({ columns: 2, wide: [0], pip: false });
  });

  it("treats an empty room as a single tile", () => {
    expect(phoneTiles(0)).toEqual({ columns: 1, wide: [], pip: false });
  });
});
