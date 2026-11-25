import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import XbtpayAccountBox from "../../components/ProfileSettings/components/XbtpayAccountBox";

const paywallFetch = jest.fn();
jest.mock("../../components/Utils/paywallClient", () => ({
  __esModule: true,
  paywallFetch: (...args: unknown[]) => paywallFetch(...args),
}));

const reply = (status: number, body: unknown) =>
  Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });

const TAKEN =
  "XBTPay already has an account with this email. Sign in to XBTPay with it and fill in Store ID and API key below, or use another email.";

function renderBox(path = "/profile") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <XbtpayAccountBox />
    </MemoryRouter>,
  );
}

function answerGet(body: unknown) {
  paywallFetch.mockImplementation((_url: string, init?: RequestInit) =>
    !init?.method || init.method === "GET" ? reply(200, body) : reply(500, {}),
  );
}

function answerPost(status: number, body: unknown) {
  const get = paywallFetch.getMockImplementation()!;
  paywallFetch.mockImplementation((url: string, init?: RequestInit) =>
    init?.method === "POST" ? reply(status, body) : get(url, init),
  );
}

const READY = { available: true, approved: true, account: null };

async function submit(email = "a@b.co") {
  fireEvent.change(await screen.findByLabelText("Email for your XBTPay login"), { target: { value: email } });
  fireEvent.click(screen.getByRole("button", { name: "Create my XBTPay account" }));
}

beforeEach(() => paywallFetch.mockReset());

describe("Your XBTPay account box", () => {
  it("hides when the paywall has no account feature", async () => {
    answerGet({ available: false, approved: true, account: null });
    renderBox();
    await waitFor(() => expect(paywallFetch).toHaveBeenCalled());
    expect(screen.queryByText("Your XBTPay account")).not.toBeInTheDocument();
  });

  it("hides on a reply that isn't about accounts", async () => {
    answerGet({ reachable: true });
    renderBox();
    await waitFor(() => expect(paywallFetch).toHaveBeenCalled());
    expect(screen.queryByText("Your XBTPay account")).not.toBeInTheDocument();
  });

  it("shows the form to an approved lawyer without an account", async () => {
    answerGet(READY);
    renderBox();
    expect(await screen.findByText("Your XBTPay account")).toBeInTheDocument();
    expect(paywallFetch.mock.calls[0][0]).toBe("/xbtpay-account");
    const button = screen.getByRole("button", { name: "Create my XBTPay account" });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Email for your XBTPay login"), { target: { value: "a@b.co" } });
    expect(button).toBeEnabled();
  });

  it("disables the button for a lawyer not yet approved", async () => {
    answerGet({ available: true, approved: false, account: null });
    renderBox();
    expect(await screen.findByText(/once your lawyer application is approved/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create my XBTPay account" })).toBeDisabled();
  });

  it("shows the login of an existing account", async () => {
    answerGet({ available: true, approved: true, account: { email: "a@b.co", created_at: "2026-11-25T10:00:00Z" } });
    renderBox();
    expect(await screen.findByText("a@b.co")).toBeInTheDocument();
    expect(screen.getByText(/Your XBTPay login is/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create my XBTPay account" })).not.toBeInTheDocument();
  });

  it("shows the link once in screen mode", async () => {
    answerGet(READY);
    answerPost(201, { email: "a@b.co", created_at: "2026-11-25T10:00:00Z", invitation_url: "http://x/inv?code=1" });
    renderBox();
    await submit("  a@b.co ");

    expect(await screen.findByDisplayValue("http://x/inv?code=1")).toBeInTheDocument();
    const open = screen.getByRole("link", { name: "Set my password in XBTPay" });
    expect(open).toHaveAttribute("href", "http://x/inv?code=1");
    expect(open).toHaveAttribute("target", "_blank");
    const post = paywallFetch.mock.calls.find(([, init]) => init?.method === "POST")!;
    expect(post[0]).toBe("/xbtpay-account");
    expect(JSON.parse(post[1].body)).toEqual({ email: "a@b.co" });
  });

  it("says XBTPay is emailing in email mode", async () => {
    answerGet(READY);
    answerPost(201, { email: "a@b.co", created_at: "2026-11-25T10:00:00Z" });
    renderBox();
    await submit();
    expect(await screen.findByText(/XBTPay is emailing/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Set my password in XBTPay" })).not.toBeInTheDocument();
  });

  it("marks the email field for a taken email", async () => {
    answerGet(READY);
    answerPost(409, { error: "x", code: "XBTPAY_EMAIL_TAKEN", details: {} });
    renderBox();
    await submit();
    expect(await screen.findByText(TAKEN)).toBeInTheDocument();
    expect(screen.getByLabelText("Email for your XBTPay login")).toHaveAttribute("aria-invalid", "true");
  });

  it("shows XBTPay unreachable", async () => {
    answerGet(READY);
    answerPost(502, {
      error: "Couldn't reach XBTPay, so no account was made. Try again in a few minutes.",
      code: "XBTPAY_UNREACHABLE",
      details: {},
    });
    renderBox();
    await submit();
    expect(await screen.findByText(/Couldn.t reach XBTPay, so no account was made/)).toBeInTheDocument();
  });

  it("shows the saved login when another tab already made the account", async () => {
    const saved = { available: true, approved: true, account: { email: "c@d.co", created_at: "2026-11-25T10:00:00Z" } };
    let gets = 0;
    paywallFetch.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return reply(409, { error: "You already made your XBTPay account.", code: "XBTPAY_ACCOUNT_EXISTS", details: {} });
      }
      gets += 1;
      return reply(200, gets === 1 ? READY : saved);
    });
    renderBox();
    await submit();
    expect(await screen.findByText("c@d.co")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create my XBTPay account" })).not.toBeInTheDocument();
  });

  it("forgets the link after leaving the page", async () => {
    answerGet(READY);
    answerPost(201, { email: "a@b.co", created_at: "2026-11-25T10:00:00Z", invitation_url: "http://x/inv" });
    const first = renderBox();
    await submit();
    expect(await screen.findByDisplayValue("http://x/inv")).toBeInTheDocument();
    first.unmount();

    answerGet({ available: true, approved: true, account: { email: "a@b.co", created_at: "2026-11-25T10:00:00Z" } });
    renderBox();
    expect(await screen.findByText(/Your XBTPay login is/)).toBeInTheDocument();
    expect(screen.queryByDisplayValue("http://x/inv")).not.toBeInTheDocument();
  });

  it("embedded: stacks the buttons", async () => {
    answerGet(READY);
    answerPost(201, { email: "a@b.co", created_at: "2026-11-25T10:00:00Z", invitation_url: "http://x/inv" });
    renderBox("/app/profile");
    await submit();
    const open = await screen.findByRole("link", { name: "Set my password in XBTPay" });
    expect(open.parentElement).toHaveStyle({ flexDirection: "column" });
  });
});
