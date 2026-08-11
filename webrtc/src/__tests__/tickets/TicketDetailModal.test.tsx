import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import TicketDetailModal from "../../components/TechAdmin/TicketDetailModal";
import api, { extractApiError } from "../../components/Utils/apiClient";
import { showAlert } from "../../components/Utils/AlertContext";
import { TicketItem } from "../../components/TechAdmin/ticketTypes";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: jest.fn(() => "mocked error"),
}));

jest.mock("../../components/Utils/AlertContext", () => ({
  showAlert: jest.fn(),
}));

function makeTicket(overrides?: Partial<TicketItem>): TicketItem {
  return {
    id: 7,
    title: "Login fails",
    body: "Users report the login spins forever.",
    reporter_user_id: 42,
    reporter_role: "lawyer",
    is_urgent: false,
    status: "ongoing",
    assignee_tech_admin_id: 5,
    screenshot_key: null,
    log_text: null,
    resolution_notes: null,
    resolved_at: null,
    escalated_at: null,
    escalated_by_tech_admin_id: null,
    escalation_title: null,
    escalation_body: null,
    escalation_urgency: null,
    escalation_delivery_status: null,
    escalation_reference_url: null,
    needs_attention: false,
    severity: "normal",
    due_date: null,
    diagnostic_context: null,
    attached_logs: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

const noop = () => undefined;

async function openWithTicket(ticket: TicketItem, props?: Partial<Parameters<typeof TicketDetailModal>[0]>) {
  (api.get as jest.Mock).mockImplementation((url: string) => {
    if (url.includes("escalation-history")) return Promise.resolve({ data: [] });
    return Promise.resolve({ data: ticket });
  });
  render(
    <TicketDetailModal
      open
      ticketId={ticket.id}
      currentUserId={5}
      isHead={false}
      onClose={noop}
      onActionComplete={noop}
      {...props}
    />
  );
  await waitFor(() => expect(screen.getByText(new RegExp(`#${ticket.id}`))).toBeInTheDocument());
}

describe("TicketDetailModal", () => {
  afterEach(() => jest.clearAllMocks());

  it("renders nothing when open=false", () => {
    render(
      <TicketDetailModal
        open={false}
        ticketId={7}
        currentUserId={5}
        isHead={false}
        onClose={noop}
        onActionComplete={noop}
      />
    );
    expect(screen.queryByText(/Login fails/)).not.toBeInTheDocument();
  });

  it("renders Overview fields, including a deleted-reporter fallback", async () => {
    await openWithTicket(makeTicket({ reporter_user_id: null, due_date: "2026-02-01T00:00:00.000Z" }));

    expect(screen.getByText(/Login fails/)).toBeInTheDocument();
    expect(screen.getByText("Users report the login spins forever.")).toBeInTheDocument();
    expect(screen.getByText(/\(deleted account\)/)).toBeInTheDocument();
  });

  it("renders client and server logs from attached_logs, with a mode line", async () => {
    await openWithTicket(
      makeTicket({
        attached_logs: {
          mode: "last_20",
          collected_at: "2026-01-01T00:00:00.000Z",
          client: [{ ts: "t1", level: "error", message: "client boom" }],
          server: [{ ts: "t2", level: "WARN", target: "src", message: "server warned" }],
        },
      })
    );

    fireEvent.click(screen.getByText("Logs"));

    expect(screen.getByText(/Last 20 entries/)).toBeInTheDocument();
    expect(screen.getByText(/client boom/)).toBeInTheDocument();
    expect(screen.getByText(/server warned/)).toBeInTheDocument();
  });

  it("falls back to the legacy log_text accordion when attached_logs is null", async () => {
    await openWithTicket(makeTicket({ attached_logs: null, log_text: "old pasted log blob" }));

    fireEvent.click(screen.getByText("Logs"));

    expect(screen.getByText("No logs were attached to this ticket.")).toBeInTheDocument();
    expect(screen.getByText("Legacy pasted log text")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Legacy pasted log text"));
    expect(screen.getByText("old pasted log blob")).toBeInTheDocument();
  });

  it("does not throw on a malformed attached_logs shape and shows the empty state", async () => {
    await openWithTicket(makeTicket({ attached_logs: "not-an-object" as unknown as TicketItem["attached_logs"] }));

    fireEvent.click(screen.getByText("Logs"));
    expect(screen.getByText("No logs were attached to this ticket.")).toBeInTheDocument();
  });

  it("renders an image for a data:image screenshot and nothing for an unsafe value", async () => {
    await openWithTicket(makeTicket({ screenshot_key: "data:image/png;base64,AAAA" }));
    expect(screen.getByAltText("Reporter screenshot")).toBeInTheDocument();
  });

  it("does not render an <img> for a javascript: URL disguised as a screenshot", async () => {
    await openWithTicket(makeTicket({ screenshot_key: "javascript:alert(1)" }));
    expect(screen.queryByAltText("Reporter screenshot")).not.toBeInTheDocument();
  });

  describe("action gating", () => {
    it("free + unassigned: only Claim", async () => {
      await openWithTicket(makeTicket({ status: "free", assignee_tech_admin_id: null }));
      expect(screen.getByText("Claim")).toBeInTheDocument();
      expect(screen.queryByText("Unclaim")).not.toBeInTheDocument();
      expect(screen.queryByText(/Escalate/)).not.toBeInTheDocument();
    });

    it("ongoing + current user is assignee: Unclaim, Resolve, Escalate", async () => {
      await openWithTicket(makeTicket({ status: "ongoing", assignee_tech_admin_id: 5 }), { currentUserId: 5 });
      expect(screen.getByText("Unclaim")).toBeInTheDocument();
      expect(screen.getByText(/Resolve/)).toBeInTheDocument();
      expect(screen.getByText(/Escalate/)).toBeInTheDocument();
    });

    it("ongoing + other assignee, not head: no mutating buttons", async () => {
      await openWithTicket(makeTicket({ status: "ongoing", assignee_tech_admin_id: 99 }), {
        currentUserId: 5,
        isHead: false,
      });
      expect(screen.queryByText("Unclaim")).not.toBeInTheDocument();
      expect(screen.queryByText(/Resolve/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Escalate/)).not.toBeInTheDocument();
    });

    it("ongoing + other assignee, head: Resolve but not Escalate", async () => {
      await openWithTicket(makeTicket({ status: "ongoing", assignee_tech_admin_id: 99 }), {
        currentUserId: 5,
        isHead: true,
      });
      expect(screen.getByText(/Resolve/)).toBeInTheDocument();
      expect(screen.queryByText(/Escalate/)).not.toBeInTheDocument();
    });

    it("resolved: no mutating buttons", async () => {
      await openWithTicket(makeTicket({ status: "resolved", assignee_tech_admin_id: 5 }), { currentUserId: 5 });
      expect(screen.queryByText("Unclaim")).not.toBeInTheDocument();
      expect(screen.queryByText(/Resolve/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Escalate/)).not.toBeInTheDocument();
    });

    it("currentUserId null is permissive: ongoing ticket still shows Resolve/Escalate", async () => {
      await openWithTicket(makeTicket({ status: "ongoing", assignee_tech_admin_id: 99 }), { currentUserId: null });
      expect(screen.getByText(/Resolve/)).toBeInTheDocument();
      expect(screen.getByText(/Escalate/)).toBeInTheDocument();
    });
  });

  it("Resolve prompts for notes and posts them (not the old hardcoded string)", async () => {
    const onActionComplete = jest.fn();
    (api.post as jest.Mock).mockResolvedValue({ data: { status: "ok" } });
    await openWithTicket(makeTicket({ status: "ongoing", assignee_tech_admin_id: 5 }), {
      currentUserId: 5,
      onActionComplete,
    });

    fireEvent.click(screen.getByText(/Resolve/));
    const dialog = screen.getByText("Resolve Ticket").closest("div") as HTMLElement;
    const resolveButton = within(screen.getByRole("dialog", { name: /Resolve Ticket/i }) as HTMLElement).getByText(
      "Resolve"
    );
    expect(resolveButton.closest("button")).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Resolution notes/), { target: { value: "Fixed the auth check" } });
    fireEvent.click(resolveButton);

    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/api/tickets/7/resolve", { resolution_notes: "Fixed the auth check" }));
    expect(onActionComplete).toHaveBeenCalledWith("resolve", 7);
    void dialog;
  });

  it("Escalate renders an urgency combobox (not free text) with the fixed options, and posts on submit", async () => {
    const onActionComplete = jest.fn();
    (api.post as jest.Mock).mockResolvedValue({
      data: { status: "ok", escalation_delivery_status: "logged_fallback", escalation_reference_url: null },
    });
    await openWithTicket(makeTicket({ status: "ongoing", assignee_tech_admin_id: 5 }), {
      currentUserId: 5,
      onActionComplete,
    });

    fireEvent.click(screen.getByText(/Escalate/));
    expect(screen.getByText(/sent to the maintainer team automatically/)).toBeInTheDocument();
    expect(screen.getByRole("combobox")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/What the maintainers need to know/), {
      target: { value: "Reproduced on staging" },
    });
    fireEvent.click(screen.getByText("Submit Escalation"));

    await waitFor(() =>
      expect(api.post).toHaveBeenCalledWith("/api/tickets/7/escalate", {
        title: "Login fails",
        body: "Reproduced on staging",
        urgency: "high",
      })
    );
    expect(onActionComplete).toHaveBeenCalledWith("escalate", 7);
  });

  it("fetches escalation history once when the Escalation tab is first opened", async () => {
    await openWithTicket(makeTicket());
    fireEvent.click(screen.getByText(/Escalation/));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith("/api/tickets/7/escalation-history"));
    const callCountAfterFirstOpen = (api.get as jest.Mock).mock.calls.filter((c) =>
      String(c[0]).includes("escalation-history")
    ).length;

    fireEvent.click(screen.getByText("Overview"));
    fireEvent.click(screen.getByText(/Escalation/));

    const callCountAfterSecondOpen = (api.get as jest.Mock).mock.calls.filter((c) =>
      String(c[0]).includes("escalation-history")
    ).length;
    expect(callCountAfterSecondOpen).toBe(callCountAfterFirstOpen);
  });

  it("a failed history fetch shows a warning but still renders the rest of the panel", async () => {
    (api.get as jest.Mock).mockImplementation((url: string) => {
      if (url.includes("escalation-history")) return Promise.reject(new Error("boom"));
      return Promise.resolve({ data: makeTicket() });
    });
    (extractApiError as jest.Mock).mockReturnValue("could not load history");

    render(
      <TicketDetailModal
        open
        ticketId={7}
        currentUserId={5}
        isHead={false}
        onClose={noop}
        onActionComplete={noop}
      />
    );
    await waitFor(() => expect(screen.getByText(/#7/)).toBeInTheDocument());
    fireEvent.click(screen.getByText(/Escalation/));

    await waitFor(() => expect(screen.getByText("could not load history")).toBeInTheDocument());
    expect(screen.getByText("This ticket has not been escalated.")).toBeInTheDocument();
  });

  it("surfaces a 409 conflict message from claim", async () => {
    (api.post as jest.Mock).mockRejectedValue(new Error("conflict"));
    (extractApiError as jest.Mock).mockReturnValue("Ticket already claimed");
    await openWithTicket(makeTicket({ status: "free", assignee_tech_admin_id: null }));

    fireEvent.click(screen.getByText("Claim"));
    await waitFor(() => expect(screen.getByText("Ticket already claimed")).toBeInTheDocument());
  });

  it("onActionComplete fires with the action and ticket id after a successful claim", async () => {
    const onActionComplete = jest.fn();
    (api.post as jest.Mock).mockResolvedValue({ data: { status: "ok" } });
    await openWithTicket(makeTicket({ status: "free", assignee_tech_admin_id: null }), { onActionComplete });

    fireEvent.click(screen.getByText("Claim"));
    await waitFor(() => expect(showAlert).toHaveBeenCalled());
    expect(onActionComplete).toHaveBeenCalledWith("claim", 7);
  });
});
