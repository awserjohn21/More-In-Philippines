import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import InvitesPanel from "../../components/SuperAdmin/Accounts/InvitesPanel";
import api from "../../components/Utils/apiClient";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: jest.fn(() => "error"),
}));

jest.mock("../../components/Utils/AlertContext", () => ({
  __esModule: true,
  showAlert: jest.fn(),
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

function invite(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    invited_role: "paralegal",
    full_name: `Invitee ${id}`,
    department: null,
    status: "pending",
    expires_at: "2026-11-01T00:00:00Z",
    used_at: null,
    created_at: "2026-10-20T00:00:00Z",
    ...overrides,
  };
}

type Params = { status: string; page: number; limit: number };

/** A fake list endpoint: `rowsFor` answers each filter, paged six at a time like the server. */
function serve(rowsFor: (status: string) => ReturnType<typeof invite>[]) {
  mockedApi.get.mockImplementation((_url: string, config: { params: Params }) => {
    const { status, page, limit } = config.params;
    const rows = rowsFor(status);
    const counts = {
      active: rowsFor("active").length,
      used: rowsFor("used").length,
      expired: rowsFor("expired").length,
      revoked: rowsFor("revoked").length,
      all: rowsFor("all").length,
    };
    return Promise.resolve({
      data: { items: rows.slice(page * limit, page * limit + limit), total: rows.length, counts },
    });
  });
}

const many = (n: number, overrides: Record<string, unknown> = {}) =>
  Array.from({ length: n }, (_, i) => invite(i + 1, overrides));

const lastParams = (): Params => {
  const calls = mockedApi.get.mock.calls;
  return calls[calls.length - 1][1].params;
};

/** jsdom reports 0px, so every breakpoint has to be answered explicitly. */
function setViewport(isPhone: boolean) {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: isPhone,
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
    dispatchEvent: jest.fn(),
  }));
}

beforeEach(() => {
  jest.clearAllMocks();
  setViewport(false);
});

describe("InvitesPanel — one page of invites at a time", () => {
  it("opens on active invites, six at a time", async () => {
    serve((s) => (s === "active" || s === "all" ? many(3) : []));
    render(<InvitesPanel />);

    await waitFor(() =>
      expect(mockedApi.get).toHaveBeenCalledWith("/api/host/invites", {
        params: { status: "active", page: 0, limit: 6 },
      }),
    );
    expect(await screen.findByText("Invitee 1")).toBeInTheDocument();
  });

  it("shows each filter's count, and a filter starts from its first page", async () => {
    serve((s) => ({ active: many(14), used: many(3), expired: many(2), revoked: many(1), all: many(20) })[s] ?? []);
    render(<InvitesPanel />);

    expect(await screen.findByRole("button", { name: /Active\s*\(14\)/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Used\s*\(3\)/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Expired\s*\(2\)/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Revoked\s*\(1\)/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /All\s*\(20\)/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Page 2" }));
    await waitFor(() => expect(lastParams()).toEqual({ status: "active", page: 1, limit: 6 }));

    fireEvent.click(screen.getByRole("button", { name: /Expired\s*\(2\)/ }));
    await waitFor(() => expect(lastParams()).toEqual({ status: "expired", page: 0, limit: 6 }));
  });

  it("puts onboarding's footer under the table: the range and a gapped pager", async () => {
    serve((s) => (s === "active" ? many(40) : []));
    render(<InvitesPanel />);

    expect(await screen.findByText("1–6 of 40")).toBeInTheDocument();
    for (const n of [1, 2, 3, 7]) {
      expect(screen.getByRole("button", { name: `Page ${n}` })).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: "Page 4" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Page 7" }));
    await waitFor(() => expect(lastParams()).toEqual({ status: "active", page: 6, limit: 6 }));
    expect(await screen.findByText("37–40 of 40")).toBeInTheDocument();
  });

  it("gives a phone Previous / Next with the page count", async () => {
    setViewport(true);
    serve((s) => (s === "active" ? many(40) : []));
    render(<InvitesPanel />);

    expect(await screen.findByText("Page 1 of 7")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(lastParams()).toEqual({ status: "active", page: 1, limit: 6 }));
  });

  // Nothing marks an invite expired when its date passes; the server reports it, and an expired
  // link can't be redeemed, so there is nothing left to revoke.
  it("offers Revoke only on invites that are really pending", async () => {
    serve((s) => (s === "all" ? [invite(1), invite(2, { status: "expired" })] : []));
    render(<InvitesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /All\s*\(2\)/ }));

    const pendingRow = (await screen.findByText("Invitee 1")).closest("tr") as HTMLElement;
    const expiredRow = screen.getByText("Invitee 2").closest("tr") as HTMLElement;
    expect(within(pendingRow).getByRole("button", { name: "Revoke" })).toBeInTheDocument();
    expect(within(expiredRow).queryByRole("button", { name: "Revoke" })).not.toBeInTheDocument();
  });

  it("reloads the same page after a revoke, and steps back when that page empties", async () => {
    let active = many(7);
    serve((s) => (s === "active" ? active : []));
    mockedApi.post.mockImplementation((url: string) => {
      active = active.filter((i) => url !== `/api/host/invites/${i.id}/revoke`);
      return Promise.resolve({ data: { status: "ok" } });
    });
    render(<InvitesPanel />);

    fireEvent.click(await screen.findByRole("button", { name: "Page 2" }));
    fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));

    await waitFor(() => expect(mockedApi.post).toHaveBeenCalledWith("/api/host/invites/7/revoke"));
    await waitFor(() => expect(lastParams()).toEqual({ status: "active", page: 0, limit: 6 }));
    expect(await screen.findByText("1–6 of 6")).toBeInTheDocument();
  });

  it("names the filter when it has no invites", async () => {
    serve(() => []);
    render(<InvitesPanel />);
    expect(await screen.findByText("No active invites.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /All\s*\(0\)/ }));
    expect(await screen.findByText("No invites yet.")).toBeInTheDocument();
  });

  it("shows each status as a pill, with the days an active invite has left", async () => {
    const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
    serve((s) =>
      s === "all"
        ? [
            invite(1, { expires_at: inDays(3.5) }),
            invite(2, { status: "used" }),
            invite(3, { status: "expired" }),
            invite(4, { status: "revoked" }),
          ]
        : [],
    );
    render(<InvitesPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /All\s*\(4\)/ }));

    const row = (name: string) => screen.getByText(name).closest("tr") as HTMLElement;
    await screen.findByText("Invitee 4");
    expect(within(row("Invitee 1")).getByText("Active")).toBeInTheDocument();
    expect(within(row("Invitee 1")).getByText("4 days left")).toBeInTheDocument();
    expect(within(row("Invitee 2")).getByText("Used")).toBeInTheDocument();
    expect(within(row("Invitee 3")).getByText("Expired")).toBeInTheDocument();
    expect(within(row("Invitee 4")).getByText("Revoked")).toBeInTheDocument();
  });

  // Paralegal is the only role an invite can carry, so a Role column said the same thing on every row.
  it("drops the Role column", async () => {
    serve((s) => (s === "active" ? many(1) : []));
    render(<InvitesPanel />);
    await screen.findByText("Invitee 1");

    expect(screen.getByRole("columnheader", { name: "Name" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Role" })).not.toBeInTheDocument();
  });

  it("lists invites as cards on a phone, each with its own Revoke", async () => {
    setViewport(true);
    serve((s) => (s === "active" ? many(2) : []));
    render(<InvitesPanel />);

    const card = await screen.findByRole("listitem", { name: "Invitee 1" });
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(within(card).getByText("Active")).toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(mockedApi.post).toHaveBeenCalledWith("/api/host/invites/1/revoke"));
  });
});
