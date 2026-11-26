import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import CallToast from "../../components/Video/CallToast";

// The one-line call message above the bar: "The host muted you." and "Sound is paused."

describe("CallToast", () => {
  it("shows its message, and an error is announced at once", () => {
    render(<CallToast open message="The host muted you." severity="error" onClose={() => {}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("The host muted you.");
  });

  it("runs its action and then closes", async () => {
    const run = jest.fn();
    const onClose = jest.fn();
    render(<CallToast open message="The host muted you." severity="error" action={{ label: "Unmute", run }} onClose={onClose} />);
    await userEvent.click(screen.getByRole("button", { name: "Unmute" }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
  });

  it("closes from its dismiss button", async () => {
    const onClose = jest.fn();
    render(<CallToast open message="Sound is paused." severity="info" onClose={onClose} />);
    expect(screen.getByRole("status")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("closes itself after 6 seconds unless told to stay", () => {
    jest.useFakeTimers();
    const gone = jest.fn();
    const stays = jest.fn();
    render(
      <>
        <CallToast open message="a" severity="error" onClose={gone} />
        <CallToast open message="b" severity="info" autoHideMs={null} onClose={stays} />
      </>,
    );
    act(() => { jest.advanceTimersByTime(6100); });
    expect(gone).toHaveBeenCalled();
    expect(stays).not.toHaveBeenCalled();
    jest.useRealTimers();
  });
});
