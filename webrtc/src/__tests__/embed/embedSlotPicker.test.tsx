import { fireEvent, render, screen } from "@testing-library/react";
import { addDays, format, isSameMonth, startOfDay } from "date-fns";
import { EmbedContinueBar, EmbedSlotPicker } from "../../components/Client/Calendar/EmbedSlotPicker";
import type { TimeSlot } from "../../components/Client/Calendar/bookingAvailability";

const today = startOfDay(new Date());
const slot = (day: Date, id: string, display: string): TimeSlot => {
  const start = new Date(day);
  start.setHours(parseInt(display, 10));
  return { id, display, available: true, startTime: start, endTime: start };
};
const openDay = addDays(today, 2);
const slotsFor = (d: Date) =>
  startOfDay(d).getTime() === openDay.getTime() ? [slot(d, "a", "9:00 AM"), slot(d, "b", "10:00 AM"), slot(d, "c", "11:00 AM")] : [];

function setup(over = {}) {
  const props = {
    slotsFor,
    selectedDate: today,
    selectedSlotId: "",
    onSelectDay: jest.fn(),
    onSelectSlot: jest.fn(),
    ...over,
  };
  render(<EmbedSlotPicker {...props} />);
  return props;
}

describe("EmbedSlotPicker", () => {
  it("shows the empty-day message and jumps to the next day with times", () => {
    const p = setup();
    expect(screen.getByText("No open slots this day.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Next day with times/ }));
    expect(p.onSelectDay).toHaveBeenCalledWith(openDay);
  });

  it("lists the day's times as a grid and selects one", () => {
    const p = setup({ selectedDate: openDay });
    expect(screen.queryByText("No open slots this day.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "10:00 AM" }));
    expect(p.onSelectSlot).toHaveBeenCalledWith("b");
  });

  it("marks only days with open times with a dot", () => {
    setup();
    expect(screen.getAllByTestId("day-dot")).toHaveLength(1);
  });

  it("tapping a day with times selects it", () => {
    const p = setup();
    fireEvent.click(screen.getByRole("button", { name: format(openDay, "EEE d MMM") }));
    expect(p.onSelectDay).toHaveBeenCalledWith(openDay);
  });

  it("shows a whole month as a seven-column grid", () => {
    setup();
    expect(screen.getByTestId("month-grid")).toBeInTheDocument();
    expect(screen.getAllByTestId("weekday")).toHaveLength(7);
  });

  it("greys out a day without times so it cannot be picked", () => {
    const closed = isSameMonth(addDays(openDay, -1), openDay) ? addDays(openDay, -1) : addDays(openDay, 1);
    setup();
    expect(screen.getByRole("button", { name: format(closed, "EEE d MMM") })).toBeDisabled();
  });

  it("opens on the month of the first open time, and the arrows change month", () => {
    const far = addDays(today, 40);
    const farSlots = (d: Date) => (startOfDay(d).getTime() === far.getTime() ? [slot(d, "f", "9:00 AM")] : []);
    setup({ slotsFor: farSlots });
    expect(screen.getByText(`Select a date · ${format(far, "MMMM yyyy")}`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(screen.queryByText(`Select a date · ${format(far, "MMMM yyyy")}`)).not.toBeInTheDocument();
  });
});

describe("EmbedSlotPicker labels", () => {
  const at = (h: number, m = 0) => { const d = new Date(openDay); d.setHours(h, m); return d; };
  const ranged = (d: Date) =>
    startOfDay(d).getTime() === openDay.getTime()
      ? [{ id: "r", display: "10 AM - 10:50 AM", available: true, startTime: at(10), endTime: at(10, 50) }]
      : [];

  it("shows each time as its start only, so three fit across a phone", () => {
    setup({ slotsFor: ranged, selectedDate: openDay });
    expect(screen.getByRole("button", { name: "10:00 AM" })).toBeInTheDocument();
    expect(screen.queryByText("10 AM - 10:50 AM")).not.toBeInTheDocument();
  });

  it("names the month over the dates and the day and length over the times", () => {
    setup({ slotsFor: ranged, selectedDate: openDay });
    expect(screen.getByText(new RegExp(`Select a date · ${openDay.toLocaleString("en-US", { month: "long" })}`))).toBeInTheDocument();
    expect(screen.getByText(/· 50 min$/)).toBeInTheDocument();
  });
});

describe("EmbedContinueBar", () => {
  it("is disabled with a hint until a time is chosen", () => {
    const onContinue = jest.fn();
    const { rerender } = render(<EmbedContinueBar ready={false} onContinue={onContinue} />);
    const btn = screen.getByRole("button", { name: "Pick a time to continue" });
    expect(btn).toBeDisabled();
    rerender(<EmbedContinueBar ready onContinue={onContinue} />);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onContinue).toHaveBeenCalled();
  });
});
