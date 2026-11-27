import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import PhoneCallBar from "../../components/Video/PhoneCallBar";

const setup = (over: Partial<React.ComponentProps<typeof PhoneCallBar>> = {}) => {
  const props = {
    isMuted: false,
    isCameraOff: false,
    handRaised: false,
    chatUnread: 0,
    docked: false,
    onToggleMute: jest.fn(),
    onToggleCamera: jest.fn(),
    onToggleHand: jest.fn(),
    onOpenChat: jest.fn(),
    onPresent: jest.fn(),
    onOther: jest.fn(),
    onLeave: jest.fn(),
    ...over,
  };
  render(<PhoneCallBar {...props} />);
  return props;
};

const allButtonsNamed = () =>
  screen.getAllByRole("button").forEach((b) => expect(b).toHaveAccessibleName());

describe("PhoneCallBar", () => {
  it("ends the call from the centre button", async () => {
    const p = setup();
    await userEvent.click(screen.getByRole("button", { name: "Leave call" }));
    expect(p.onLeave).toHaveBeenCalledTimes(1);
  });

  it("names the muted state on the mic and camera pill", () => {
    setup({ isMuted: true });
    expect(screen.getByRole("button", { name: "Microphone and camera: muted" })).toBeInTheDocument();
  });

  it("runs each More tray button and folds the tray back", async () => {
    const p = setup({ chatUnread: 3 });
    const more = () => userEvent.click(screen.getByRole("button", { name: "More controls" }));

    await more();
    expect(screen.getByText("3")).toBeInTheDocument();
    allButtonsNamed();
    await userEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect(p.onOpenChat).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Leave call" })).toBeInTheDocument();

    await more();
    await userEvent.click(screen.getByRole("button", { name: "Present a document" }));
    expect(p.onPresent).toHaveBeenCalledTimes(1);

    await more();
    await userEvent.click(screen.getByRole("button", { name: "Raise hand" }));
    expect(p.onToggleHand).toHaveBeenCalledTimes(1);

    await more();
    await userEvent.click(screen.getByRole("button", { name: "Other controls" }));
    expect(p.onOther).toHaveBeenCalledWith(expect.any(HTMLElement));

    await more();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("button", { name: "Leave call" })).toBeInTheDocument();
  });

  it("leaves Present out when there is nothing to present", async () => {
    setup({ onPresent: undefined });
    await userEvent.click(screen.getByRole("button", { name: "More controls" }));
    expect(screen.queryByRole("button", { name: "Present a document" })).not.toBeInTheDocument();
  });

  it("offers Share in the More tray when the browser can share a screen", async () => {
    const onShare = jest.fn();
    setup({ onShare });
    await userEvent.click(screen.getByRole("button", { name: "More controls" }));
    await userEvent.click(screen.getByRole("button", { name: "Share your screen" }));
    expect(onShare).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Leave call" })).toBeInTheDocument();
  });

  it("leaves Share out when the browser can't share a screen", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "More controls" }));
    expect(screen.queryByRole("button", { name: "Share your screen" })).not.toBeInTheDocument();
  });

  it("turns Share into Stop while sharing", async () => {
    const onShare = jest.fn();
    setup({ onShare, isSharing: true });
    await userEvent.click(screen.getByRole("button", { name: "More controls" }));
    await userEvent.click(screen.getByRole("button", { name: "Stop sharing" }));
    expect(onShare).toHaveBeenCalledTimes(1);
  });

  it("toggles the mic and camera from the pill's tray", async () => {
    const p = setup({ isCameraOff: true });
    const pill = () => userEvent.click(screen.getByRole("button", { name: /^Microphone and camera/ }));

    await pill();
    allButtonsNamed();
    await userEvent.click(screen.getByRole("button", { name: "Mute microphone" }));
    expect(p.onToggleMute).toHaveBeenCalledTimes(1);

    await pill();
    await userEvent.click(screen.getByRole("button", { name: "Turn camera on" }));
    expect(p.onToggleCamera).toHaveBeenCalledTimes(1);
  });

  it("names every button on the closed bar", () => {
    setup();
    allButtonsNamed();
  });
});
