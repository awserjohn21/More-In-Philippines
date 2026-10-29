import { seasonalProp, seasonalTip, tipsFor, PAROL_TIP, NEW_YEAR_TIP } from "../../components/Landing/seasonal";
import { APRIL_TIPS, LANDING_TIPS } from "../../components/Landing/landingTips";

// Local-time dates (month is 0-based).
const d = (m: number, day: number, y = 2026) => new Date(y, m, day, 12);

describe("seasonalTip", () => {
  it.each([
    ["15 Dec", d(11, 15), null],
    ["16 Dec", d(11, 16), PAROL_TIP],
    ["24 Dec", d(11, 24), PAROL_TIP],
    ["25 Dec", d(11, 25), null],
    ["1 Jan", d(0, 1), NEW_YEAR_TIP],
    ["1 Apr", d(3, 1), null],
    ["an ordinary day", d(5, 10), null],
  ])("%s", (_n, date, expected) => expect(seasonalTip(date)).toBe(expected));
});

describe("seasonalProp and tipsFor", () => {
  it("holds a parol in parol season and a year sign on 1 January", () => {
    expect(seasonalProp(d(11, 20))).toEqual({ kind: "parol" });
    expect(seasonalProp(d(0, 1, 2027))).toEqual({ kind: "sign", text: "2027" });
    expect(seasonalProp(d(5, 10))).toBeNull();
  });

  it("swaps in the legalese tips only on 1 April", () => {
    expect(tipsFor(d(3, 1))).toBe(APRIL_TIPS);
    expect(tipsFor(d(3, 2))).toBe(LANDING_TIPS);
    expect(tipsFor(d(2, 31))).toBe(LANDING_TIPS);
  });
});
