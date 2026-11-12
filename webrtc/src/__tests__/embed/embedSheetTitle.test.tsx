import { MemoryRouter } from "react-router-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import EmbedSheetView from "../../components/Routes/EmbedSheetView";

jest.mock("../../components/Routes/embedGuards", () => {
  const { useAppNavigate } = jest.requireActual("../../hooks/useAppNavigate");
  const { useEmbedSheetTitle } = jest.requireActual("../../components/Routes/embedSheetTitle");
  const Titled = () => {
    useEmbedSheetTitle("Pay with XBTPay");
    return <span>paying</span>;
  };
  const Book = () => {
    const navigate = useAppNavigate();
    return <button onClick={() => navigate("/screening/certificate-indigency")}>leave</button>;
  };
  return {
    guardedEmbedPages: {
      lawyerBookings: <Titled />,
      book: <Book />,
      certificate: <span>certificate</span>,
      bookingDetail: <span>detail</span>,
      adminCalendar: <span>calendar</span>,
      profile: <span>profile</span>,
    },
  };
});

function open(to: string) {
  render(
    <MemoryRouter initialEntries={["/app/lawyers"]}>
      <EmbedSheetView to={to} state={null} onClose={() => {}} onLeave={() => {}} />
    </MemoryRouter>,
  );
}

describe("EmbedSheetView title", () => {
  it("shows the title a page asks for in place of the route's own", () => {
    open("/app/lawyers/3/bookings");
    expect(screen.getByRole("heading", { name: "Pay with XBTPay" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Book a consult" })).not.toBeInTheDocument();
  });

  it("goes back to the route's title when that page is gone", () => {
    open("/app/book/3");
    expect(screen.getByRole("heading", { name: "Request consult" })).toBeInTheDocument();
    fireEvent.click(screen.getByText("leave"));
    expect(screen.getByRole("heading", { name: "Certificate of Indigency" })).toBeInTheDocument();
  });
});
