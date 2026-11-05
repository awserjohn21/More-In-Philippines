import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import MonthlyProBonoCodeManager from "../../components/ProfileSettings/components/ProBonoCodeManager";

const now = new Date();
const month = now.getMonth() + 1;
const year = now.getFullYear();

const code = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  code: `CODE-${String(id).padStart(4, "0")}-AAAA-BBBB`,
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
let generateResponse: { ok: boolean; body: unknown } = { ok: true, body: {} };
const reply = (ok: boolean, body: unknown) => Promise.resolve({ ok, json: () => Promise.resolve(body) });
jest.mock("../../components/Utils/paywallClient", () => ({
  __esModule: true,
  paywallFetch: (url: string) => {
    if (url.startsWith("/lawyer-monthly-probono-codes/")) return reply(true, codes);
    if (url.startsWith("/generate-monthly-probono-code")) return reply(generateResponse.ok, generateResponse.body);
    return reply(true, { annual_limit: 60, valid_year: year, generated_count: 1, remaining: 59 });
  },
}));

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn(() => Promise.resolve({ data: {} })) },
}));

const renderManager = () =>
  render(<MemoryRouter><MonthlyProBonoCodeManager lawyerId={106} /></MemoryRouter>);

describe("several active codes at once", () => {
  it("lists every unused code and counts them", async () => {
    codes = [code(1), code(2), code(3)];
    renderManager();

    expect(await screen.findByText("CODE-0001-AAAA-BBBB")).toBeInTheDocument();
    expect(screen.getByText("CODE-0002-AAAA-BBBB")).toBeInTheDocument();
    expect(screen.getByText("CODE-0003-AAAA-BBBB")).toBeInTheDocument();
    expect(screen.getByText("3 of 10 active")).toBeInTheDocument();
  });

  it("still offers Generate with one code already active", async () => {
    codes = [code(1)];
    renderManager();

    expect(await screen.findByRole("button", { name: /Generate Code/ })).toBeEnabled();
  });

  it("does not count a used code, an expired one, or one given outside the Philippines", async () => {
    codes = [
      code(1),
      code(2, { is_used: true }),
      code(3, { valid_month: month === 1 ? 12 : month - 1, valid_year: month === 1 ? year - 1 : year }),
      code(4, { counts_toward_limit: false }),
    ];
    renderManager();

    expect(await screen.findByText("1 of 10 active")).toBeInTheDocument();
  });

  it("hides Generate at 10 active codes and says why", async () => {
    codes = Array.from({ length: 10 }, (_, i) => code(i + 1));
    renderManager();

    expect(await screen.findByText("10 of 10 active")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Generate Code/ })).toBeNull();
    expect(screen.getByText(/already have 10 unused pro bono codes/)).toBeInTheDocument();
  });

  it("shows the server's message when it refuses the 11th", async () => {
    codes = [code(1)];
    generateResponse = {
      ok: false,
      body: { error: "You already have 10 unused pro bono codes.", code: "PROBONO_ACTIVE_LIMIT_REACHED" },
    };
    renderManager();

    fireEvent.click(await screen.findByRole("button", { name: /Generate Code/ }));

    expect(await screen.findByText("You already have 10 unused pro bono codes.")).toBeInTheDocument();
  });
});
