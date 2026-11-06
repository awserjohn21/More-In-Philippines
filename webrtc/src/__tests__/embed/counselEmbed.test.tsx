import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ThemeProvider } from "@mui/material";
import { MemoryRouter } from "react-router-dom";

import { buildTheme } from "../../theme";
import CounselPage from "../../components/Admin/Counsel/CounselPage";
import api from "../../components/Utils/apiClient";
import { resetPracticeAreasCache } from "../../components/Utils/practiceAreas";

jest.mock("../../components/Utils/apiClient", () => {
  const actual = jest.requireActual("../../components/Utils/apiClient");
  return {
    __esModule: true,
    default: { get: jest.fn(), post: jest.fn() },
    extractApiError: actual.extractApiError,
    extractApiErrorCode: actual.extractApiErrorCode,
  };
});
jest.mock("../../components/Utils/AlertContext", () => ({
  __esModule: true,
  showAlert: jest.fn(),
  showConfirm: jest.fn(() => Promise.resolve(true)),
}));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
  __esModule: true,
  convertToHex: jest.fn((npub: string) => npub),
  fetchMetadata: jest.fn(() => Promise.resolve(null)),
  fetchMetadataMany: jest.fn((hexes: string[]) =>
    Promise.resolve(new Map(hexes.map((h) => [h, { display_name: "Maria Santos" }])))),
}));
jest.mock("../../components/Routes/EmbedSheetView", () => ({
  __esModule: true,
  default: ({ to, onClose }: { to: string; onClose: (notice?: string) => void }) => (
    <div>
      sheet:{to}
      <button onClick={() => onClose()}>close-sheet</button>
      <button onClick={() => onClose("You're booked.")}>finish-booking</button>
    </div>
  ),
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

function wire() {
  mockedApi.post.mockResolvedValue({ data: { id: 1 } });
  mockedApi.get.mockImplementation((url: string, config?: { params?: Record<string, unknown> }) => {
    if (url === "/db_api/user") return Promise.resolve({ data: { user: { npub: "npub1me" } } });
    if (url === "/db_api/lawyers") {
      return Promise.resolve({ data: { items: [{ id: 7, npub: "npub1colleague", specialization: ["Litigation", "Real Estate"] }], total: 1 } });
    }
    if (url === "/db_api/practice_areas") return Promise.resolve({ data: ["Litigation", "Real Estate"] });
    if (url === "/api/matters") {
      return Promise.resolve({ data: [{ id: 55, client_npub: "npub1client000000000000", title: "Consultation matter", created_at: "2026-09-01T09:00:00Z" }] });
    }
    if (url === "/api/referrals") return Promise.resolve({ data: config?.params?.role ? [] : [] });
    return Promise.resolve({ data: [] });
  });
}

const renderAt = (path: string) =>
  render(
    <ThemeProvider theme={buildTheme("dark")}>
      <MemoryRouter initialEntries={[path]}><CounselPage /></MemoryRouter>
    </ThemeProvider>,
  );

beforeEach(() => {
  jest.clearAllMocks();
  resetPracticeAreasCache();
  wire();
});

describe("Counsel tab in the embed", () => {
  it("shows a colleague card with area tags and the two actions", async () => {
    renderAt("/app/admin/counsel");
    const card = (await screen.findByRole("heading", { name: "Maria Santos" })).closest("article") as HTMLElement;
    expect(within(card).getByText("Litigation")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Refer a matter" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Book" })).toBeInTheDocument();
  });

  it("titles the page as the phone app does, and makes Book the main action", async () => {
    renderAt("/app/admin/counsel");
    const card = (await screen.findByRole("heading", { name: "Maria Santos" })).closest("article") as HTMLElement;
    expect(screen.queryByRole("heading", { name: "Counsel network" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Counsel" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Book" })).toHaveClass("MuiButton-contained");
    expect(within(card).getByRole("button", { name: "Refer a matter" })).toHaveClass("MuiButton-outlined");
  });

  it("opens the booking sheet from Book", async () => {
    renderAt("/app/admin/counsel");
    fireEvent.click(await screen.findByRole("button", { name: "Book" }));
    expect(await screen.findByText("sheet:/app/book/7")).toBeInTheDocument();
  });

  it("marks a colleague booked only once the booking sheet finishes, not on tapping Book", async () => {
    renderAt("/app/admin/counsel");
    fireEvent.click(await screen.findByRole("button", { name: "Book" }));
    await screen.findByText("sheet:/app/book/7");
    expect(screen.queryByText("Consult booked")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("close-sheet"));
    expect(screen.queryByText("Consult booked")).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Book" }));
    fireEvent.click(await screen.findByText("finish-booking"));
    expect(await screen.findByText("Consult booked")).toBeInTheDocument();
  });

  it("offers the practice areas as pills and filters by the one picked", async () => {
    renderAt("/app/admin/counsel");
    await screen.findByRole("heading", { name: "Maria Santos" });
    const pills = await screen.findByRole("group", { name: "Practice area" });
    fireEvent.click(await within(pills).findByRole("button", { name: "Real Estate" }));
    expect(within(pills).getByRole("button", { name: "Real Estate" })).toHaveAttribute("aria-pressed", "true");
    await waitFor(() =>
      expect(mockedApi.get).toHaveBeenCalledWith("/db_api/lawyers", { params: expect.objectContaining({ specialization: "Real Estate" }) }),
    );
  });

  it("refers a matter from a bottom drawer with the send button pinned", async () => {
    renderAt("/app/admin/counsel");
    fireEvent.click(await screen.findByRole("button", { name: "Refer a matter" }));

    const drawer = await screen.findByRole("dialog", { name: /Refer a matter/ });
    expect(drawer.className).toContain("MuiDrawer-paper");
    expect(within(drawer).getByRole("button", { name: /Send referral/ })).toBeDisabled();

    fireEvent.mouseDown(within(drawer).getByLabelText(/Which matter/i));
    fireEvent.click(await screen.findByRole("option"));
    fireEvent.change(within(drawer).getByLabelText(/Note for your colleague/i), { target: { value: "Please." } });
    fireEvent.click(within(drawer).getByRole("button", { name: /Send referral/ }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith("/api/referrals", { referred_to_lawyer_id: 7, matter_id: 55, note: "Please." }),
    );
  });

  it("keeps the centred dialog and Book consult on the normal site", async () => {
    renderAt("/admin/counsel");
    fireEvent.click(await screen.findByRole("button", { name: "Refer a matter" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.className).toContain("MuiDialog-paper");
    expect(screen.getByRole("button", { name: "Book consult", hidden: true })).toBeInTheDocument();
  });
});
