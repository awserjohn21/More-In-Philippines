import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import DockControl from "../../components/Video/DockControl";
import LeaveSplitButton from "../../components/Video/LeaveSplitButton";
import CameraOffAvatar from "../../components/Video/CameraOffAvatar";

// The call bar's three presentational pieces. VideoConference itself is too heavy to mount in Jest
// (WebRTC, signalling), so the behaviour that matters to a user is pinned here: a button shows its
// word and state, Leave call never ends the session for others, and End session sits one step
// behind a menu that only a host is offered.

describe("DockControl", () => {
  it("shows its word under the icon and reports its on/off state", async () => {
    const onClick = jest.fn();
    render(<DockControl label="Unmute" ariaLabel="Unmute microphone" icon={<span>i</span>} tone="off" pressed={false} onClick={onClick} />);

    const button = screen.getByRole("button", { name: "Unmute microphone" });
    expect(screen.getByText("Unmute")).toBeInTheDocument();
    expect(button).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("omits aria-pressed for a button that is not a toggle", () => {
    render(<DockControl label="Devices" icon={<span>i</span>} onClick={() => {}} />);
    expect(screen.getByRole("button", { name: "Devices" })).not.toHaveAttribute("aria-pressed");
  });

  it("drops the word on a phone but keeps the accessible name", () => {
    render(<DockControl compact label="Mute" ariaLabel="Mute microphone" icon={<span>i</span>} onClick={() => {}} />);
    expect(screen.getByRole("button", { name: "Mute microphone" })).toBeInTheDocument();
    expect(screen.queryByText("Mute")).not.toBeInTheDocument();
  });

  it("shows an unread count when there is one and nothing when there is not", () => {
    const { rerender } = render(<DockControl label="Chat" icon={<span>i</span>} badge={3} onClick={() => {}} />);
    expect(screen.getByText("3")).toBeInTheDocument();
    rerender(<DockControl label="Chat" icon={<span>i</span>} badge={0} onClick={() => {}} />);
    expect(screen.queryByText("0")).not.toBeInTheDocument();
  });
});

describe("LeaveSplitButton", () => {
  it("offers only Leave Call to someone who cannot end the session", async () => {
    const onLeave = jest.fn();
    render(<LeaveSplitButton onLeave={onLeave} />);

    expect(screen.queryByRole("button", { name: "More ways to leave" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Leave call" }));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it("keeps End session behind the menu so Leave Call cannot end it for everyone", async () => {
    const onLeave = jest.fn();
    const onEndSession = jest.fn();
    render(<LeaveSplitButton onLeave={onLeave} onEndSession={onEndSession} />);

    expect(screen.queryByRole("menuitem", { name: /end session for everyone/i })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Leave call" }));
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(onEndSession).not.toHaveBeenCalled();
  });

  it("ends the session from the menu and closes it", async () => {
    const onEndSession = jest.fn();
    render(<LeaveSplitButton onLeave={() => {}} onEndSession={onEndSession} />);

    const caret = screen.getByRole("button", { name: "More ways to leave" });
    expect(caret).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(caret);
    expect(caret).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(screen.getByRole("menuitem", { name: /end session for everyone/i }));
    expect(onEndSession).toHaveBeenCalledTimes(1);
  });

  it("leaves the call from the menu too", async () => {
    const onLeave = jest.fn();
    render(<LeaveSplitButton onLeave={onLeave} onEndSession={() => {}} />);

    await userEvent.click(screen.getByRole("button", { name: "More ways to leave" }));
    await userEvent.click(screen.getByRole("menuitem", { name: /^leave call/i }));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });
});

describe("CameraOffAvatar", () => {
  it("shows initials and a Camera off caption on a large tile", () => {
    render(<CameraOffAvatar name="Saul Goodman" large />);
    expect(screen.getByText("SG")).toBeInTheDocument();
    expect(screen.getByText("Camera off")).toBeInTheDocument();
  });

  it("shows only the initials on a small filmstrip tile", () => {
    render(<CameraOffAvatar name="Saul Goodman" />);
    expect(screen.getByText("SG")).toBeInTheDocument();
    expect(screen.queryByText("Camera off")).not.toBeInTheDocument();
  });

  it("still reads as a person when the name is missing", () => {
    render(<CameraOffAvatar name="" large />);
    expect(screen.getByText("?")).toBeInTheDocument();
  });
});
