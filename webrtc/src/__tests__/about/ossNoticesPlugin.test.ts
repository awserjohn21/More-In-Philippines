import { collectNotices, SERVER_ONLY_ROOTS } from "../../../vite-plugins/ossNotices";

describe("ossNotices plugin", () => {
  const { notices, texts } = collectNotices(process.cwd());
  const names = new Set(notices.map((n) => n.name));

  it("gives every package a licence text", () => {
    expect(notices.filter((n) => n.text === null).map((n) => n.name)).toEqual([]);
  });

  it("falls back to the standard text, marked as such, for packages with no licence file", () => {
    const seedrandom = notices.find((n) => n.name === "seedrandom");
    expect(seedrandom).toBeDefined();
    const text = texts[seedrandom!.text as number];
    expect(text).toMatch(/^Standard MIT text; the package ships no licence file\./);
    expect(text).toContain("Permission is hereby granted");
    expect(text).not.toContain("{{copyright}}");
  });

  it("leaves out server-only roots", () => {
    for (const root of SERVER_ONLY_ROOTS) expect(names.has(root)).toBe(false);
    expect(names.has("express")).toBe(false);
    expect(names.has("peerjs")).toBe(true);
  });
});
