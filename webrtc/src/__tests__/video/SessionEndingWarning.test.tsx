import { act, render, screen } from "@testing-library/react";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../theme";
import SessionEndingWarning from "../../components/Video/SessionEndingWarning";

const NOW = new Date("2026-11-20T09:50:00Z").getTime();

const show = (props: { endsAt: number | null; bookedEndsAt?: number | null; variant?: "banner" | "chip" }) =>
  render(
    <ThemeProvider theme={lightTheme}>
      <SessionEndingWarning {...props} />
    </ThemeProvider>,
  );

describe("SessionEndingWarning", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });
  afterEach(() => jest.useRealTimers());

  it("counts down to the end of the booked time first", () => {
    show({ bookedEndsAt: NOW + 10 * 60_000, endsAt: NOW + 30 * 60_000 });
    expect(screen.getByText(/your booked time ends in 10:00/i)).toBeInTheDocument();
    expect(screen.getByText(/80-minute limit/i)).toBeInTheDocument();
  });

  it("switches to the room-closing countdown once the booked time is over", () => {
    show({ bookedEndsAt: NOW + 2_000, endsAt: NOW + 20 * 60_000 + 2_000 });
    act(() => { jest.advanceTimersByTime(3_000); });
    expect(screen.getByText(/your booked time is over/i)).toBeInTheDocument();
    expect(screen.getByText(/this room closes in 19:59/i)).toBeInTheDocument();
  });

  it("shows nothing once the room's time is up", () => {
    const { container } = show({ bookedEndsAt: NOW - 20 * 60_000, endsAt: NOW + 1_000 });
    act(() => { jest.advanceTimersByTime(2_000); });
    expect(container).toBeEmptyDOMElement();
  });

  it("keeps the old single message when the server sends no booked time", () => {
    show({ endsAt: NOW + 5 * 60_000 });
    expect(screen.getByText(/this session ends in 5:00/i)).toBeInTheDocument();
  });

  it("shrinks to a minutes-left chip on a phone, counting the booked time first", () => {
    const { rerender } = show({ variant: "chip", bookedEndsAt: NOW + 5 * 60_000, endsAt: NOW + 30 * 60_000 });
    expect(screen.getByText("5 min left")).toBeInTheDocument();
    rerender(
      <ThemeProvider theme={lightTheme}>
        <SessionEndingWarning variant="chip" bookedEndsAt={NOW - 1_000} endsAt={NOW + 12 * 60_000} />
      </ThemeProvider>,
    );
    expect(screen.getByText("12 min left")).toBeInTheDocument();
  });

  it("shows nothing before the server's warning arrives", () => {
    const { container } = show({ endsAt: null, bookedEndsAt: null });
    expect(container).toBeEmptyDOMElement();
  });
});
