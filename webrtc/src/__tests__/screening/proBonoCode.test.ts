import { isProBonoCodeFormat, normaliseProBonoCode } from "../../components/Utils/proBonoCode";

describe("pro bono code helpers", () => {
  it("normalises case, separators and Crockford look-alikes like the backend", () => {
    expect(normaliseProBonoCode(" 01o1-iL2z \n")).toBe("0101112Z");
  });

  it("accepts the displayed format in any presentation", () => {
    expect(isProBonoCodeFormat("ABCD-EFGH-JKMN-PQRS")).toBe(true);
    expect(isProBonoCodeFormat("abcd efgh jkmn pqrs")).toBe(true);
    expect(isProBonoCodeFormat("ABCDEFGHJKMNPQRS")).toBe(true);
  });

  it("still accepts a legacy 64-hex code", () => {
    expect(isProBonoCodeFormat("a".repeat(64))).toBe(true);
  });

  it("rejects wrong lengths and letters outside the alphabet", () => {
    expect(isProBonoCodeFormat("ABCD-EFGH-JKMN")).toBe(false);
    expect(isProBonoCodeFormat("UUUU-UUUU-UUUU-UUUU")).toBe(false);
    expect(isProBonoCodeFormat("not-a-pro-bono-code")).toBe(false);
  });
});
