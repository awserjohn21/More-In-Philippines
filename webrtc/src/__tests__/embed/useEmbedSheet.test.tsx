import { MemoryRouter } from "react-router-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { useEmbedSheet } from "../../components/Routes/EmbedSheet";

const mockNavigate = jest.fn();
jest.mock("react-router-dom", () => ({
  ...jest.requireActual("react-router-dom"),
  useNavigate: () => mockNavigate,
}));
jest.mock("../../components/Routes/EmbedSheetView", () => ({
  __esModule: true,
  default: ({ to, onClose }: { to: string; onClose: (notice?: string) => void }) => (
    <div>
      sheet:{to}
      <button onClick={() => onClose("Booked")}>finish</button>
    </div>
  ),
}));

function Probe() {
  const sheet = useEmbedSheet();
  return (
    <>
      <button onClick={() => sheet.open("/admin/calendar")}>cal</button>
      <button onClick={() => sheet.open("/book/5", { lawyer: { id: "5" } })}>book</button>
      {sheet.element}
      <span>notice:{sheet.notice ?? "none"}</span>
      <button onClick={sheet.clearNotice}>clear</button>
    </>
  );
}

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Probe />
    </MemoryRouter>,
  );

beforeEach(() => mockNavigate.mockReset());

describe("useEmbedSheet", () => {
  it("opens a sheet under /app and does not navigate", async () => {
    renderAt("/app/admin/dashboard");
    fireEvent.click(screen.getByText("cal"));
    expect(await screen.findByText("sheet:/app/admin/calendar")).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("navigates as before on the normal site", () => {
    renderAt("/admin/dashboard");
    fireEvent.click(screen.getByText("cal"));
    expect(mockNavigate).toHaveBeenCalledWith("/admin/calendar");
    fireEvent.click(screen.getByText("book"));
    expect(mockNavigate).toHaveBeenCalledWith("/book/5", { state: { lawyer: { id: "5" } } });
    expect(screen.queryByText(/^sheet:/)).not.toBeInTheDocument();
  });

  it("closes the sheet and keeps the notice it finished with until cleared", async () => {
    renderAt("/app/lawyers");
    fireEvent.click(screen.getByText("cal"));
    fireEvent.click(await screen.findByText("finish"));
    expect(screen.queryByText(/^sheet:/)).not.toBeInTheDocument();
    expect(screen.getByText("notice:Booked")).toBeInTheDocument();
    fireEvent.click(screen.getByText("clear"));
    expect(screen.getByText("notice:none")).toBeInTheDocument();
  });
});
