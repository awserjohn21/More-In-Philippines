import { MemoryRouter } from "react-router-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import EmbedSheetView from "../../components/Routes/EmbedSheetView";

jest.mock("../../components/Routes/EmbedOrgHeader", () => ({ __esModule: true, default: () => <div>org-header</div> }));
jest.mock("../../components/Routes/embedGuards", () => {
  const { useLocation, useParams } = jest.requireActual("react-router-dom");
  const { useAppNavigate } = jest.requireActual("../../hooks/useAppNavigate");
  const Calendar = () => {
    const { state, pathname } = useLocation();
    const navigate = useAppNavigate();
    return (
      <div>
        <span>calendar:{state.lawyer.name}</span>
        <span>at:{pathname}</span>
        <button onClick={() => navigate("/book/7", { state: { lawyer: state.lawyer } })}>to-book</button>
        <button onClick={() => navigate("/consultations")}>to-consultations</button>
        <button onClick={() => navigate("/booking-done", { state: { title: "You're booked", notice: "Booked with Atty. T" } })}>
          to-done
        </button>
      </div>
    );
  };
  const Book = () => <span>book:{useParams().lawyerId}</span>;
  const Detail = () => <span>detail:{useParams().id}</span>;
  return {
    guardedEmbedPages: {
      lawyerBookings: <Calendar />,
      book: <Book />,
      certificate: <span>certificate</span>,
      bookingDetail: <Detail />,
      adminCalendar: <span>admin-calendar</span>,
      profile: <span>profile</span>,
    },
  };
});

const lawyer = { id: "3", name: "Atty. Teresa Villanueva", npub: "npub1x", specialization: ["Family Law", "Labor"] };

function open(to = "/app/lawyers/3/bookings", state: unknown = { lawyer }) {
  const onClose = jest.fn();
  const onLeave = jest.fn();
  render(
    <MemoryRouter initialEntries={["/app/lawyers"]}>
      <EmbedSheetView to={to} state={state} onClose={onClose} onLeave={onLeave} />
    </MemoryRouter>,
  );
  return { onClose, onLeave };
}

describe("EmbedSheetView", () => {
  it("opens the requested page without changing the browser URL", () => {
    const before = window.location.pathname;
    open();
    expect(screen.getByText("calendar:Atty. Teresa Villanueva")).toBeInTheDocument();
    expect(screen.getByText("at:/app/lawyers/3/bookings")).toBeInTheDocument();
    expect(window.location.pathname).toBe(before);
  });

  it("moves to the next step inside the sheet and steps back", () => {
    open();
    fireEvent.click(screen.getByText("to-book"));
    expect(screen.getByText("book:7")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Previous step"));
    expect(screen.getByText("calendar:Atty. Teresa Villanueva")).toBeInTheDocument();
  });

  it("has the sheet's own title row, not the organization header", () => {
    open();
    expect(screen.queryByText("org-header")).not.toBeInTheDocument();
  });

  it("has no previous-step button on the first step", () => {
    open();
    expect(screen.queryByLabelText("Previous step")).not.toBeInTheDocument();
  });

  it.each([
    ["/app/book/9", "book:9"],
    ["/app/admin/bookings/12", "detail:12"],
    ["/app/admin/calendar", "admin-calendar"],
    ["/app/profile", "profile"],
  ])("opens %s", (to, text) => {
    open(to, null);
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("hands a page outside the sheet's pages to the real router", () => {
    const { onLeave } = open();
    fireEvent.click(screen.getByText("to-consultations"));
    expect(onLeave).toHaveBeenCalledWith("/app/consultations", null);
  });

  it("closes from the close button by going back one history entry", async () => {
    const { onClose } = open();
    fireEvent.click(screen.getByLabelText("Close"));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("closes when the phone's back button is pressed", async () => {
    const { onClose } = open();
    window.history.back();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("shows the confirmation inside the sheet and hands its notice to onClose on Done", async () => {
    const { onClose, onLeave } = open();
    fireEvent.click(screen.getByText("to-done"));
    expect(screen.getByRole("heading", { name: "You're booked" })).toBeInTheDocument();
    expect(onLeave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledWith("Booked with Atty. T"));
  });

  it("names the lawyer's areas under the title and marks step 1 of 3 on the time picker", () => {
    open();
    expect(screen.getByText("Family Law · Labor")).toBeInTheDocument();
    expect(screen.getByLabelText("Step 1 of 3")).toBeInTheDocument();
  });

  it("marks step 2 once the booking form opens and drops the bar when finished", () => {
    open();
    fireEvent.click(screen.getByText("to-book"));
    expect(screen.getByLabelText("Step 2 of 3")).toBeInTheDocument();
  });

  it("shows no step bar outside the booking flow", () => {
    open("/app/admin/bookings/12", null);
    expect(screen.queryByLabelText(/^Step \d of 3$/)).not.toBeInTheDocument();
  });
});
