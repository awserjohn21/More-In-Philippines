import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import TechAdminDashboard from "../../components/TechAdmin/TechAdminDashboard";
import api, { extractApiError } from "../../components/Utils/apiClient";
import { getNamespacedAccountInfo } from "../../components/Utils/AuthContext";
import { TicketListItem, TicketAction } from "../../components/TechAdmin/ticketTypes";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
  extractApiError: jest.fn(() => "mocked error"),
}));

jest.mock("../../components/Utils/AlertContext", () => ({
  showAlert: jest.fn(),
}));

jest.mock("../../components/Utils/AuthContext", () => ({
  getActiveAuthContext: jest.fn(() => "tech_admin"),
  getNamespacedAccountInfo: jest.fn(() => ({ isHeadTechAdmin: false })),
}));

let capturedModalProps: {
  open: boolean;
  ticketId: number | null;
  onActionComplete: (action: TicketAction, ticketId: number) => void;
} | null = null;

jest.mock("../../components/TechAdmin/TicketDetailModal", () => ({
  __esModule: true,
  default: (props: {
    open: boolean;
    ticketId: number | null;
    onActionComplete: (action: TicketAction, ticketId: number) => void;
  }) => {
    capturedModalProps = props;
    return props.open ? <div data-testid="modal-probe">ticket:{props.ticketId}</div> : null;
  },
}));

function makeTicket(overrides?: Partial<TicketListItem>): TicketListItem {
  return {
    id: 1,
    title: "Something broke",
    body: "A very long description of the issue that should be clamped in the compact card view.",
    reporter_user_id: 10,
    reporter_role: "lawyer",
    is_urgent: false,
    status: "free",
    assignee_tech_admin_id: null,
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
    has_diagnostic_context: false,
    has_attached_logs: false,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("TechAdminDashboard ticket board", () => {
  beforeEach(() => {
    capturedModalProps = null;
    (getNamespacedAccountInfo as jest.Mock).mockReturnValue({ isHeadTechAdmin: false });
    (api.get as jest.Mock).mockImplementation((url: string) => {
      if (url === "/api/techadmin/pending") return Promise.resolve({ data: [] });
      return Promise.resolve({ data: [] });
    });
  });

  afterEach(() => jest.clearAllMocks());

  it("renders one compact card per ticket without the full body or a <pre>", async () => {
    (api.get as jest.Mock).mockImplementation((url: string) =>
      url === "/api/tickets" ? Promise.resolve({ data: [makeTicket()] }) : Promise.resolve({ data: [] })
    );

    render(<TechAdminDashboard />);
    await waitFor(() => expect(screen.getByText(/Something broke/)).toBeInTheDocument());

    expect(document.querySelector("pre")).toBeNull();
  });

  it("clicking a card opens the modal with that ticket's id", async () => {
    (api.get as jest.Mock).mockImplementation((url: string) =>
      url === "/api/tickets" ? Promise.resolve({ data: [makeTicket({ id: 42 })] }) : Promise.resolve({ data: [] })
    );

    render(<TechAdminDashboard />);
    await waitFor(() => expect(screen.getByText(/Something broke/)).toBeInTheDocument());

    fireEvent.click(screen.getByText(/Something broke/));

    expect(screen.getByTestId("modal-probe")).toHaveTextContent("ticket:42");
  });

  it("clicking Claim on a free-bucket card does not open the modal, and posts /claim", async () => {
    (api.get as jest.Mock).mockImplementation((url: string) =>
      url === "/api/tickets" ? Promise.resolve({ data: [makeTicket({ id: 5, status: "free" })] }) : Promise.resolve({ data: [] })
    );
    (api.post as jest.Mock).mockResolvedValue({ data: { status: "ok" } });

    render(<TechAdminDashboard />);
    await waitFor(() => expect(screen.getByText("Claim")).toBeInTheDocument());

    fireEvent.click(screen.getByText("Claim"));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/api/tickets/5/claim", {}));
    expect(screen.queryByTestId("modal-probe")).not.toBeInTheDocument();
  });

  it("switching bucket refetches with the new bucket param", async () => {
    render(<TechAdminDashboard />);
    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith("/api/tickets", { params: { bucket: "free", urgent_only: false } })
    );

    fireEvent.click(screen.getByText("Ongoing"));

    await waitFor(() =>
      expect(api.get).toHaveBeenCalledWith("/api/tickets", { params: { bucket: "ongoing", urgent_only: false } })
    );
  });

  it("onActionComplete from the modal triggers a refetch and closes the modal", async () => {
    (api.get as jest.Mock).mockImplementation((url: string) =>
      url === "/api/tickets" ? Promise.resolve({ data: [makeTicket({ id: 9 })] }) : Promise.resolve({ data: [] })
    );

    render(<TechAdminDashboard />);
    await waitFor(() => expect(screen.getByText(/Something broke/)).toBeInTheDocument());
    fireEvent.click(screen.getByText(/Something broke/));
    expect(screen.getByTestId("modal-probe")).toBeInTheDocument();

    const callsBefore = (api.get as jest.Mock).mock.calls.filter((c) => c[0] === "/api/tickets").length;
    capturedModalProps?.onActionComplete("resolve", 9);

    await waitFor(() => expect(screen.queryByTestId("modal-probe")).not.toBeInTheDocument());
    const callsAfter = (api.get as jest.Mock).mock.calls.filter((c) => c[0] === "/api/tickets").length;
    expect(callsAfter).toBeGreaterThan(callsBefore);
  });

  it("shows the head-only pending approvals card when isHeadTechAdmin is true", async () => {
    (getNamespacedAccountInfo as jest.Mock).mockReturnValue({ isHeadTechAdmin: true });
    (api.get as jest.Mock).mockImplementation((url: string) => {
      if (url === "/api/techadmin/pending") {
        return Promise.resolve({
          data: [{ user_id: 1, npub: "npub1x", full_name: "Jane", department: null, approval_status: "pending", deactivated_at: null }],
        });
      }
      return Promise.resolve({ data: [] });
    });

    render(<TechAdminDashboard />);
    await waitFor(() => expect(screen.getByText("Pending Tech Admin Approvals")).toBeInTheDocument());
    expect(screen.getByText("Jane")).toBeInTheDocument();
  });

  it("does not show the approvals card for a non-head tech admin", async () => {
    render(<TechAdminDashboard />);
    await waitFor(() => expect(screen.getByText("Ticket Board")).toBeInTheDocument());
    expect(screen.queryByText("Pending Tech Admin Approvals")).not.toBeInTheDocument();
  });

  it("shows a load error via showAlert when the ticket fetch fails", async () => {
    (api.get as jest.Mock).mockImplementation((url: string) =>
      url === "/api/tickets" ? Promise.reject(new Error("down")) : Promise.resolve({ data: [] })
    );

    render(<TechAdminDashboard />);
    await waitFor(() => expect(extractApiError).toHaveBeenCalled());
  });
});
