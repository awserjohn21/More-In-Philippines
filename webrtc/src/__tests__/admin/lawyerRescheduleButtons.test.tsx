// Lawyers reach "Reschedule" from where they look first: the dashboard's Next session card, the
// calendar's side panel, and each booked row of the phone app's calendar. Each offers it only
// before the session starts.
import { fireEvent, render, screen, within } from "@testing-library/react";
import { ThemeProvider } from "@mui/material/styles";

import NextSessionCard from "../../components/Admin/NextSessionCard";
import ScheduleSidePanel from "../../components/Admin/Calendar/ScheduleSidePanel";
import EmbedWeekCalendar from "../../components/Admin/EmbedWeekCalendar";
import { lightTheme } from "../../theme";
import type { BookingResponse } from "../../components/Admin/Calendar/LawyerCalendar";

const FUTURE_START = "2099-11-20T04:00:00Z";
const FUTURE_END = "2099-11-20T04:50:00Z";

const slot = (over: Partial<BookingResponse> = {}) =>
  ({ id: 42, client_id: 7, start_time: FUTURE_START, end_time: FUTURE_END, status: "booked", ...over }) as BookingResponse;

const withTheme = (ui: React.ReactElement) => render(<ThemeProvider theme={lightTheme}>{ui}</ThemeProvider>);

describe("Next session card", () => {
  it("offers Reschedule beside Open booking before the session starts", () => {
    const onOpen = jest.fn();
    const onReschedule = jest.fn();
    withTheme(<NextSessionCard booking={slot()} clientName="Maria Santos" now={new Date("2099-11-18T00:00:00Z")} onOpen={onOpen} onReschedule={onReschedule} />);

    fireEvent.click(screen.getByRole("button", { name: "Reschedule" }));
    expect(onReschedule).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Open booking" })).toBeInTheDocument();
  });

  it("drops Reschedule once the session is in progress", () => {
    withTheme(<NextSessionCard booking={slot()} clientName="Maria Santos" now={new Date("2099-11-20T04:10:00Z")} onOpen={jest.fn()} onReschedule={jest.fn()} />);

    expect(screen.getByText("In progress")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reschedule" })).not.toBeInTheDocument();
  });
});

describe("calendar side panel", () => {
  const panel = (over: Partial<Parameters<typeof ScheduleSidePanel>[0]> = {}) =>
    withTheme(
      <ScheduleSidePanel
        event={{ id: 42, start_time: FUTURE_START, end_time: FUTURE_END } as never}
        kind="booked"
        title="Maria Santos"
        monoTitle={false}
        canModify={false}
        canDrag
        onDetails={jest.fn()}
        onReschedule={jest.fn()}
        onEdit={jest.fn()}
        onDelete={jest.fn()}
        {...over}
      />,
    );

  it("offers Details and Reschedule on an upcoming booking", () => {
    const onReschedule = jest.fn();
    panel({ onReschedule });

    expect(screen.getByRole("button", { name: "Details" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reschedule" }));
    expect(onReschedule).toHaveBeenCalledTimes(1);
  });

  it("offers only Details on a past booking", () => {
    panel({ event: { id: 42, start_time: "2000-01-01T04:00:00Z", end_time: "2000-01-01T04:50:00Z" } as never });

    expect(screen.getByRole("button", { name: "Details" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reschedule" })).not.toBeInTheDocument();
  });

  it("offers no Reschedule on the lawyer's own blocked time", () => {
    panel({ kind: "unavailable", canModify: true });

    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reschedule" })).not.toBeInTheDocument();
  });
});

describe("phone app calendar", () => {
  it("gives a booked row Open and Reschedule, and blocked time neither", () => {
    const onOpenBooking = jest.fn();
    withTheme(
      <EmbedWeekCalendar
        weekEvents={[slot(), slot({ id: 43, client_id: null, start_time: "2099-11-20T06:00:00Z", end_time: "2099-11-20T07:00:00Z", status: "unavailable" })]}
        clientNames={{ 7: "Maria Santos" }}
        onOpenBooking={onOpenBooking}
      />,
    );

    const row = screen.getByText(/Maria Santos/).closest("div.MuiBox-root") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Reschedule" }));
    expect(onOpenBooking).toHaveBeenLastCalledWith(42, true);
    fireEvent.click(within(row).getByRole("button", { name: "Open" }));
    expect(onOpenBooking).toHaveBeenLastCalledWith(42, false);

    expect(screen.getByText("Unavailable")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Reschedule" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Open" })).toHaveLength(1);
  });
});
