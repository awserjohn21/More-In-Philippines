import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import MessageMeta from "../../components/Chat/MessageMeta";

// The foot of a message bubble in the client and lawyer Messages pages: the time, with the
// delivery state as an icon on the same line instead of a word on a line of its own.
describe("MessageMeta", () => {
  it("puts a Delivered icon on the same line as the time", () => {
    render(<MessageMeta time="10:47 AM" status="delivered" />);
    const icon = screen.getByRole("img", { name: "Delivered" });
    expect(icon.parentElement).toBe(screen.getByText("10:47 AM").parentElement);
  });

  it("takes the bubble's ink on your own solid bubble, so the time stays readable", () => {
    render(<MessageMeta time="10:47 AM" status="sent" color="#ffffff" />);
    expect(screen.getByText("10:47 AM")).toHaveStyle({ color: "#ffffff" });
    expect(screen.getByRole("img", { name: "Sent" })).toHaveStyle({ color: "#ffffff" });
  });

  it.each([
    ["sent", "Sent"],
    ["sending", "Sending"],
  ] as const)("names the %s icon %s", (status, name) => {
    render(<MessageMeta time="10:47 AM" status={status} />);
    expect(screen.getByRole("img", { name })).toBeInTheDocument();
  });

  it("offers a Retry button for a message that failed, by click or keyboard", async () => {
    const user = userEvent.setup();
    const onRetry = jest.fn();
    render(<MessageMeta time="10:47 AM" status="failed" onRetry={onRetry} />);

    const retry = screen.getByRole("button", { name: "Not sent. Retry" });
    await user.click(retry);
    retry.focus();
    await user.keyboard("{Enter}");
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it("shows only the time on someone else's message", () => {
    render(<MessageMeta time="10:47 AM" />);
    expect(screen.getByText("10:47 AM")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
