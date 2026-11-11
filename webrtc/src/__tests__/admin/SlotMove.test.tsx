import { render, screen } from "@testing-library/react";
import { ThemeProvider } from "@mui/material";
import SlotMove from "../../components/Admin/SlotMove";
import { applyBranding, lightTheme } from "../../theme";

// Fri 11 Jan 2030 10:00-11:00 (Asia/Manila, the test time zone) moving to Sat 12 Jan, same hour.
const FROM = { start: "2030-01-11T02:00:00Z", end: "2030-01-11T03:00:00Z" };
const TO = { start: "2030-01-12T02:00:00Z", end: "2030-01-12T03:00:00Z" };

const renderMove = (from = FROM, to = TO) =>
  render(
    <ThemeProvider theme={lightTheme}>
      <SlotMove from={from} to={to} />
    </ThemeProvider>,
  );

describe("SlotMove", () => {
  it("shows each slot's month, day, weekday and time", () => {
    renderMove();
    expect(screen.getAllByText("Jan")).toHaveLength(2);
    expect(screen.getByText("11")).toBeInTheDocument();
    expect(screen.getByText("12")).toBeInTheDocument();
    expect(screen.getByText("Fri")).toBeInTheDocument();
    expect(screen.getByText("Sat")).toBeInTheDocument();
    expect(screen.getAllByText(/10:00\s*–\s*11:00\s*AM/)).toHaveLength(2);
  });

  it("names the move for a screen reader, current slot first", () => {
    renderMove();
    expect(screen.getByRole("group", { name: /From Fri, Jan 11.*to Sat, Jan 12/ })).toBeInTheDocument();
  });

  it("takes the requested card's green from the Host's accent colour", () => {
    render(
      <ThemeProvider theme={applyBranding(lightTheme, { accent_color: "#b03060" })}>
        <SlotMove from={FROM} to={TO} />
      </ThemeProvider>,
    );
    const requested = screen.getAllByText(/10:00\s*–\s*11:00\s*AM/)[1].parentElement!;
    expect(requested).toHaveStyle({ borderColor: "rgba(176, 48, 96, 0.45)" });
  });

  it("shows the start alone when a slot has no usable end", () => {
    renderMove({ ...FROM, end: "" }, { ...TO, end: "" });
    expect(screen.getAllByText(/^10:00\s*AM$/)).toHaveLength(2);
    expect(screen.queryByText(/–/)).not.toBeInTheDocument();
  });
});
