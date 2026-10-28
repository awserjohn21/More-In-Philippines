import { MemoryRouter } from "react-router-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import BookingSheet from "../../components/Client/Lawyers/BookingSheet";

jest.mock("../../components/Routes/bookingGuards", () => {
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
      </div>
    );
  };
  const Book = () => <span>book:{useParams().lawyerId}</span>;
  return { guardedBooking: { lawyerBookings: <Calendar />, book: <Book />, certificate: <span>certificate</span> } };
});

const lawyer = { id: "3", name: "Atty. Teresa Villanueva", npub: "npub1x" } as never;

function open(props: Partial<React.ComponentProps<typeof BookingSheet>> = {}) {
  const onClose = jest.fn();
  const onLeave = jest.fn();
  render(
    <MemoryRouter initialEntries={["/app/lawyers"]}>
      <BookingSheet lawyer={lawyer} onClose={onClose} onLeave={onLeave} {...props} />
    </MemoryRouter>,
  );
  return { onClose, onLeave };
}

describe("BookingSheet", () => {
  it("opens the chosen lawyer's calendar without changing the browser URL", () => {
    const before = window.location.href;
    open();
    expect(screen.getByText("calendar:Atty. Teresa Villanueva")).toBeInTheDocument();
    expect(screen.getByText("at:/app/lawyers/3/bookings")).toBeInTheDocument();
    expect(window.location.href).toBe(before);
  });

  it("moves to the booking step inside the sheet and steps back", () => {
    open();
    fireEvent.click(screen.getByText("to-book"));
    expect(screen.getByText("book:7")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Previous step"));
    expect(screen.getByText("calendar:Atty. Teresa Villanueva")).toBeInTheDocument();
  });

  it("has no previous-step button on the first step", () => {
    open();
    expect(screen.queryByLabelText("Previous step")).not.toBeInTheDocument();
  });

  it("hands a page outside the booking flow to the real router", () => {
    const { onLeave } = open();
    fireEvent.click(screen.getByText("to-consultations"));
    expect(onLeave).toHaveBeenCalledWith("/app/consultations", null);
  });

  it("closes from the close button", () => {
    const { onClose } = open();
    fireEvent.click(screen.getByLabelText("Close"));
    expect(onClose).toHaveBeenCalled();
  });
});
