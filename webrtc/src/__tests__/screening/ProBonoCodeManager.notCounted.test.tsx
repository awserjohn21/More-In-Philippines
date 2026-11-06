import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import MonthlyProBonoCodeManager from "../../components/ProfileSettings/components/ProBonoCodeManager";

const now = new Date();
const month = now.getMonth() + 1;
const year = now.getFullYear();

const code = (over: Record<string, unknown>) => ({
  id: 1,
  code: "AAAA-BBBB-CCCC-DDDD",
  description: null,
  valid_month: month,
  valid_year: year,
  valid_period: `This month ${year}`,
  is_used: false,
  used_by_user_id: null,
  created_at: now.toISOString(),
  used_at: null,
  counts_toward_limit: true,
  ...over,
});

let codes: unknown[] = [];
const ok = (body: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
jest.mock("../../components/Utils/paywallClient", () => ({
  __esModule: true,
  paywallFetch: (url: string) =>
    url.startsWith("/lawyer-monthly-probono-codes/")
      ? ok(codes)
      : ok({ annual_limit: 60, valid_year: year, generated_count: 1, remaining: 59 }),
}));

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn(() => Promise.resolve({ data: {} })) },
}));

describe("codes given to clients outside the Philippines", () => {
  it("are marked as not counted toward the lawyer's 60", async () => {
    codes = [
      code({ id: 2, code: "ABRO-ADAB-ROAD-ABRO", description: "Outside the Philippines", counts_toward_limit: false }),
      code({ id: 1 }),
    ];
    render(<MemoryRouter><MonthlyProBonoCodeManager lawyerId={106} /></MemoryRouter>);

    expect(await screen.findAllByText("Outside the Philippines, not counted")).not.toHaveLength(0);
    expect(screen.getByText("Codes given to clients outside the Philippines are not counted.")).toBeInTheDocument();
  });

  it("do not count toward the lawyer's 10 active codes", async () => {
    codes = [
      code({ id: 2, code: "ABRO-ADAB-ROAD-ABRO", description: "Outside the Philippines", counts_toward_limit: false }),
      code({ id: 1, code: "MINE-MINE-MINE-MINE" }),
    ];
    render(<MemoryRouter><MonthlyProBonoCodeManager lawyerId={106} /></MemoryRouter>);

    expect(await screen.findByText("1 of 10 active")).toBeInTheDocument();
  });
});
