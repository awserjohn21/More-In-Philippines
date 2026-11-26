import { nearestCorner, phoneTiles, pickSharePip } from "../../components/Video/phoneLayout";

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

describe("nearestCorner", () => {
  it("picks the quadrant the picture was dropped in", () => {
    expect(nearestCorner(10, 10, 400, 800)).toBe("tl");
    expect(nearestCorner(390, 10, 400, 800)).toBe("tr");
    expect(nearestCorner(10, 790, 400, 800)).toBe("bl");
    expect(nearestCorner(390, 790, 400, 800)).toBe("br");
  });

  it("sends a drop on the centre lines right and down", () => {
    expect(nearestCorner(200, 400, 400, 800)).toBe("br");
  });
});

describe("pickSharePip", () => {
  it("shows whoever is speaking", () => {
    expect(pickSharePip("b", ["a", "b"])).toBe("b");
  });

  it("falls back to the first person who joined", () => {
    expect(pickSharePip(null, ["a", "b"])).toBe("a");
  });

  it("ignores a speaker who has already left", () => {
    expect(pickSharePip("gone", ["a"])).toBe("a");
  });

  it("returns nobody when you are alone", () => {
    expect(pickSharePip(null, [])).toBeNull();
  });
});
