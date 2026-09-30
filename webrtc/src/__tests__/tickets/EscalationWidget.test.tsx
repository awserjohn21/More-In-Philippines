import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import EscalationWidget from "../../components/ErrorHandling/EscalationWidget";
import { useTokenState } from "../../components/States/AuthStates";
import api, { extractApiError } from "../../components/Utils/apiClient";
import { showAlert } from "../../components/Utils/AlertContext";
import { recordLog, clearClientLogs, uninstallGlobalErrorListeners } from "../../components/ErrorHandling/clientLogBuffer";
import { startDiagSession, recordDial, clearDiagnostics } from "../../components/Video/sessionDiagnostics";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { post: jest.fn() },
  extractApiError: jest.fn(() => "mocked error"),
}));

jest.mock("../../components/Utils/AlertContext", () => ({
  showAlert: jest.fn(),
}));

jest.mock("../../components/ErrorHandling/appVersion", () => ({
  getAppVersion: () => "test-version",
}));

describe("EscalationWidget", () => {
  beforeEach(() => {
    useTokenState.setState({ accessToken: "test-token" });
    clearClientLogs();
    clearDiagnostics();
  });

  afterEach(() => {
    uninstallGlobalErrorListeners();
    clearClientLogs();
    clearDiagnostics();
    jest.clearAllMocks();
  });

  it("renders nothing without an access token", () => {
    useTokenState.setState({ accessToken: null });
    render(<EscalationWidget />);
    expect(screen.queryByLabelText("Report an issue")).not.toBeInTheDocument();
  });

  it("opens on the Details tab with title/description/severity present", () => {
    render(<EscalationWidget />);
    fireEvent.click(screen.getByLabelText("Report an issue"));

    expect(screen.getByText("Report an Issue")).toBeInTheDocument();
    expect(screen.getByLabelText(/Title/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Description/)).toBeInTheDocument();
  });

  it("Logs tab defaults to Last 20 entries and previews seeded entries", () => {
    recordLog("error", "seeded error one");
    render(<EscalationWidget />);
    fireEvent.click(screen.getByLabelText("Report an issue"));
    fireEvent.click(screen.getByText(/Logs \(/));

    expect(screen.getByText("Last 20 entries").closest("button")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("log-preview").textContent).toContain("seeded error one");
  });

  it("switching to Latest error only shrinks the preview to the newest error", () => {
    recordLog("error", "older error");
    recordLog("warn", "a warning in between");
    recordLog("error", "newest error");
    render(<EscalationWidget />);
    fireEvent.click(screen.getByLabelText("Report an issue"));
    fireEvent.click(screen.getByText(/Logs \(/));

    fireEvent.click(screen.getByText("Latest error only"));

    const preview = screen.getByTestId("log-preview").textContent ?? "";
    expect(preview).toContain("newest error");
    expect(preview).not.toContain("older error");
  });

  it("the log preview is read-only: a <pre>, not a textbox", () => {
    recordLog("error", "some error");
    render(<EscalationWidget />);
    fireEvent.click(screen.getByLabelText("Report an issue"));
    fireEvent.click(screen.getByText(/Logs \(/));

    const preview = screen.getByTestId("log-preview");
    expect(preview.tagName).toBe("PRE");
    expect(screen.queryByRole("textbox", { name: /log/i })).not.toBeInTheDocument();
  });

  it("shows copy stating server logs are auto-attached", () => {
    render(<EscalationWidget />);
    fireEvent.click(screen.getByLabelText("Report an issue"));
    fireEvent.click(screen.getByText(/Logs \(/));

    expect(screen.getByText(/collected and attached automatically/i)).toBeInTheDocument();
  });

  it("submits with the new payload shape: client_logs, log_capture_mode, slimmed diagnostic_context", async () => {
    recordLog("error", "an error for the payload");
    (api.post as jest.Mock).mockResolvedValue({ data: {} });

    render(<EscalationWidget />);
    fireEvent.click(screen.getByLabelText("Report an issue"));
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: "Something broke" } });
    fireEvent.change(screen.getByLabelText(/Description/), { target: { value: "It broke badly" } });
    fireEvent.click(screen.getByText("Submit"));

    await waitFor(() => expect(api.post).toHaveBeenCalled());

    const [url, payload] = (api.post as jest.Mock).mock.calls[0];
    expect(url).toBe("/api/tickets");
    expect(payload.title).toBe("Something broke");
    expect(payload.body).toBe("It broke badly");
    expect(payload.log_capture_mode).toBe("last_20");
    expect(Array.isArray(payload.client_logs)).toBe(true);
    expect(payload.client_logs.some((e: { message: string }) => e.message.includes("an error for the payload"))).toBe(
      true
    );
    expect(payload).not.toHaveProperty("log_text");
    expect(payload.diagnostic_context).not.toHaveProperty("recentErrors");
    expect(payload.diagnostic_context.clientLogMode).toBe("last_20");

    expect(showAlert).toHaveBeenCalledWith("Issue reported — thank you.", "success");
  });

  it("omits videoDiagnostics when this tab was never in a video room", async () => {
    (api.post as jest.Mock).mockResolvedValue({ data: {} });

    render(<EscalationWidget />);
    fireEvent.click(screen.getByLabelText("Report an issue"));
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: "t" } });
    fireEvent.change(screen.getByLabelText(/Description/), { target: { value: "d" } });
    fireEvent.click(screen.getByText("Submit"));

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const payload = (api.post as jest.Mock).mock.calls[0][1];
    expect(payload.diagnostic_context).not.toHaveProperty("videoDiagnostics");
  });

  it("attaches a video diagnostics digest when a ticket is filed from inside a video room", async () => {
    startDiagSession("room-42", "peer-self");
    recordDial("peer-remote", "initial-join");
    (api.post as jest.Mock).mockResolvedValue({ data: {} });

    render(<EscalationWidget />);
    fireEvent.click(screen.getByLabelText("Report an issue"));
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: "Can't connect" } });
    fireEvent.change(screen.getByLabelText(/Description/), { target: { value: "Video never loaded" } });
    fireEvent.click(screen.getByText("Submit"));

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const payload = (api.post as jest.Mock).mock.calls[0][1];
    expect(payload.diagnostic_context.videoDiagnostics.roomId).toBe("room-42");
    expect(payload.diagnostic_context.videoDiagnostics.peers).toEqual(
      expect.arrayContaining([expect.objectContaining({ peerId: "peer-remote" })]),
    );
    // toEscalationDigest() strips raw addresses deliberately, since this can reach a public
    // GitHub issue -- lock that in here too, not just in sessionDiagnostics.test.ts.
    expect(payload.diagnostic_context.videoDiagnostics.peers[0]).not.toHaveProperty("local.addresses");
  });

  it("freezes the log snapshot at open time — logs recorded after opening are not sent", async () => {
    recordLog("error", "seen before open");
    (api.post as jest.Mock).mockResolvedValue({ data: {} });

    render(<EscalationWidget />);
    fireEvent.click(screen.getByLabelText("Report an issue"));

    recordLog("error", "recorded after opening");

    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: "t" } });
    fireEvent.change(screen.getByLabelText(/Description/), { target: { value: "d" } });
    fireEvent.click(screen.getByText("Submit"));

    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const payload = (api.post as jest.Mock).mock.calls[0][1];
    const messages = payload.client_logs.map((e: { message: string }) => e.message).join(" ");
    expect(messages).toContain("seen before open");
    expect(messages).not.toContain("recorded after opening");
  });

  it("shows the server error and keeps the dialog open on submit failure", async () => {
    (api.post as jest.Mock).mockRejectedValue(new Error("network down"));
    (extractApiError as jest.Mock).mockReturnValue("could not file ticket");

    render(<EscalationWidget />);
    fireEvent.click(screen.getByLabelText("Report an issue"));
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: "t" } });
    fireEvent.change(screen.getByLabelText(/Description/), { target: { value: "d" } });
    fireEvent.click(screen.getByText("Submit"));

    await waitFor(() => expect(screen.getByText("could not file ticket")).toBeInTheDocument());
    expect(screen.getByText("Report an Issue")).toBeInTheDocument();
  });

  it("disables Submit with an empty title even while on the Logs tab", () => {
    render(<EscalationWidget />);
    fireEvent.click(screen.getByLabelText("Report an issue"));
    fireEvent.change(screen.getByLabelText(/Description/), { target: { value: "d" } });
    fireEvent.click(screen.getByText(/Logs \(/));

    expect(screen.getByText("Submit").closest("button")).toBeDisabled();
  });
});
