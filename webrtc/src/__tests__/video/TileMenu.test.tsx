import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import TileMenu from "../../components/Video/TileMenu";

// The host's ⋮ on someone else's tile: a volume only the host hears, and a mute for everyone.

function setup(over: Partial<React.ComponentProps<typeof TileMenu>> = {}) {
  const props = { name: "Jun S.", volume: 1, onVolume: jest.fn(), isMuted: false, onMute: jest.fn(), ...over };
  render(<TileMenu {...props} />);
  return props;
}

describe("TileMenu", () => {
  it("is a named button that opens the options", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Options for Jun S." }));
    expect(screen.getByRole("slider", { name: "Volume for you" })).toBeInTheDocument();
    expect(screen.getByText("Only changes what you hear.")).toBeInTheDocument();
  });

  it("reports the volume as a 0 to 1 value", async () => {
    const { onVolume } = setup({ volume: 0.5 });
    await userEvent.click(screen.getByRole("button", { name: "Options for Jun S." }));
    fireEvent.keyDown(screen.getByRole("slider", { name: "Volume for you" }), { key: "ArrowLeft" });
    expect(onVolume).toHaveBeenLastCalledWith(0.45);
  });

  it("mutes the person for everyone", async () => {
    const { onMute } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Options for Jun S." }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Mute for everyone" }));
    expect(onMute).toHaveBeenCalledTimes(1);
  });

  it("offers no mute once the person is already muted", async () => {
    const { onMute } = setup({ isMuted: true });
    await userEvent.click(screen.getByRole("button", { name: "Options for Jun S." }));
    const item = screen.getByRole("menuitem", { name: "Muted" });
    expect(item).toHaveAttribute("aria-disabled", "true");
    expect(onMute).not.toHaveBeenCalled();
  });
});
