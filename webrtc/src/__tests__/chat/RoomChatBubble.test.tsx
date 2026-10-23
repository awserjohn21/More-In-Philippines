import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import RoomChatBubble from "../../components/Chat/RoomChatBubble";

// One message in the video room chat: "You" or the sender's name above it, the time and tick
// under the text, and a line under your own message naming anyone it did not reach.
describe("RoomChatBubble", () => {
  const nameFor = (npub: string) => (npub === "npub1maria" ? "Maria" : npub);
  const none = { pending: [], failed: [], left: [] };

  it("labels your own sent message You and puts the time and one tick under it", () => {
    render(<RoomChatBubble text="Opening it now" sender="Juan" isMine time="2:15 PM" status="sent" nameFor={nameFor} />);
    expect(screen.getByText("You")).toBeInTheDocument();
    expect(screen.queryByText("Juan")).not.toBeInTheDocument();
    expect(screen.getByText("2:15 PM")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Sent" })).toBeInTheDocument();
  });

  it("shows the clock instead of a Sending caption while it is going out", () => {
    render(
      <RoomChatBubble
        text="Opening it now"
        sender="Juan"
        isMine
        time="2:15 PM"
        status="sending"
        delivery={{ ...none, pending: ["npub1maria"] }}
        nameFor={nameFor}
      />,
    );
    expect(screen.getByRole("img", { name: "Sending" })).toBeInTheDocument();
    expect(screen.queryByText("Sending…")).not.toBeInTheDocument();
  });

  it("shows no tick on a message sent while alone in the room", () => {
    render(<RoomChatBubble text="Anyone here?" sender="Juan" isMine time="2:10 PM" nameFor={nameFor} />);
    expect(screen.getByText("2:10 PM")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("names the sender over someone else's message and shows no tick", () => {
    render(<RoomChatBubble text="Can you see the file?" sender="Maria Santos" isMine={false} time="2:14 PM" nameFor={nameFor} />);
    expect(screen.getByText("Maria Santos")).toBeInTheDocument();
    expect(screen.getByText("2:14 PM")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("names who a message did not reach and retries it", async () => {
    const user = userEvent.setup();
    const onRetry = jest.fn();
    render(
      <RoomChatBubble
        text="Opening it now"
        sender="Juan"
        isMine
        time="2:15 PM"
        delivery={{ ...none, failed: ["npub1maria"] }}
        nameFor={nameFor}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByText(/Not delivered to Maria/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("says when someone left before the message reached them", () => {
    render(
      <RoomChatBubble
        text="Opening it now"
        sender="Juan"
        isMine
        time="2:15 PM"
        delivery={{ ...none, left: ["npub1maria"] }}
        nameFor={nameFor}
      />,
    );
    expect(screen.getByText("Maria left before it was delivered")).toBeInTheDocument();
  });
});
