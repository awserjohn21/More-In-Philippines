import { useEffect, useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import PresenceLinkBanner, {
  PRESENCE_DOWN_ESCALATE_MS,
  RECONNECTED_FLASH_MS,
} from "../../components/Video/PresenceLinkBanner";
import { stateAfterDrop, type PresenceLinkState } from "../../components/Video/presenceLink";

// Wires a fake socket the way VideoConference does: close -> stateAfterDrop, open -> online.
class FakeSocket {
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
}

let sock: FakeSocket;
let giveUp: () => void;
let retries = 0;

function Harness({ active = true }: { active?: boolean }) {
  const [state, setState] = useState<PresenceLinkState>("online");
  useEffect(() => {
    sock = new FakeSocket();
    sock.onopen = () => setState("online");
    sock.onclose = () => setState(stateAfterDrop(navigator.onLine));
    giveUp = () => setState("lost");
  }, []);
  return (
    <PresenceLinkBanner
      state={state}
      active={active}
      onRetry={() => {
        retries += 1;
        setState("reconnecting");
      }}
    />
  );
}

beforeEach(() => {
  jest.useFakeTimers();
  retries = 0;
});
afterEach(() => jest.useRealTimers());

describe("presence connection notice", () => {
  it("shows nothing while connected", () => {
    render(<Harness />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("appears when the socket closes and clears to a brief 'Reconnected' on reopen", () => {
    render(<Harness />);
    act(() => sock.onclose?.());
    expect(screen.getByRole("status").textContent).toContain("Reconnecting");

    act(() => sock.onopen?.());
    expect(screen.getByRole("status").textContent).toBe("Reconnected");

    act(() => {
      jest.advanceTimersByTime(RECONNECTED_FLASH_MS + 1);
    });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("escalates if it stays down past the threshold", () => {
    render(<Harness />);
    act(() => sock.onclose?.());
    act(() => {
      jest.advanceTimersByTime(PRESENCE_DOWN_ESCALATE_MS + 1);
    });
    expect(screen.getByRole("alert").textContent).toContain("Still trying to reconnect");
  });

  it("offers a retry once retries are exhausted", () => {
    render(<Harness />);
    act(() => sock.onclose?.());
    act(() => giveUp());
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retries).toBe(1);
  });

  it("shows nothing once the user has left or the session ended", () => {
    const { rerender } = render(<Harness />);
    act(() => sock.onclose?.());
    rerender(<Harness active={false} />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
