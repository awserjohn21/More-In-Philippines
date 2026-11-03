import { act, render, screen } from "@testing-library/react";
import { usePullToRefresh } from "../../hooks/usePullToRefresh";
import { pull, touch } from "../../test/touch";

function Harness({ onRefresh, enabled }: { onRefresh: () => unknown; enabled?: () => boolean }) {
  const { ref, pull: distance, refreshing } = usePullToRefresh<HTMLDivElement>(onRefresh, enabled);
  return (
    <div ref={ref} data-testid="root">
      <div data-testid="inner" style={{ overflowY: "auto" }}><span data-testid="row">row</span></div>
      <output data-testid="state">{`${distance}|${refreshing}`}</output>
    </div>
  );
}

const setup = (enabled?: () => boolean) => {
  const onRefresh = jest.fn(() => Promise.resolve());
  render(<Harness onRefresh={onRefresh} enabled={enabled} />);
  return { onRefresh, root: screen.getByTestId("root") };
};

const flush = () => act(async () => { await Promise.resolve(); });
const scrollPageTo = (top: number) =>
  Object.defineProperty(document, "scrollingElement", { value: { scrollTop: top }, configurable: true });

beforeEach(() => {
  jest.useFakeTimers();
  scrollPageTo(0);
});
afterEach(() => jest.useRealTimers());

describe("usePullToRefresh", () => {
  it("refreshes once on a pull past the trigger at the top", async () => {
    const { onRefresh, root } = setup();
    pull(root, 140);
    await flush();
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("does nothing for a pull under 64 px", async () => {
    const { onRefresh, root } = setup();
    pull(root, 120);
    await flush();
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("does nothing when the page is scrolled down", async () => {
    const { onRefresh, root } = setup();
    scrollPageTo(200);
    pull(root, 200);
    await flush();
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("leaves an inner list that is scrolled down to scroll", async () => {
    const { onRefresh } = setup();
    screen.getByTestId("inner").scrollTop = 50;
    const last = pull(screen.getByTestId("row"), 200);
    await flush();
    expect(onRefresh).not.toHaveBeenCalled();
    expect(last.defaultPrevented).toBe(false);
  });

  it("ignores a mostly sideways swipe", async () => {
    const { onRefresh, root } = setup();
    pull(root, 140, 300);
    await flush();
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("holds the spinner for at least 500 ms and ignores a second pull meanwhile", async () => {
    const { onRefresh, root } = setup();
    pull(root, 140);
    await flush();
    expect(screen.getByTestId("state")).toHaveTextContent("64|true");
    pull(root, 140);
    await flush();
    expect(onRefresh).toHaveBeenCalledTimes(1);
    act(() => { jest.advanceTimersByTime(499); });
    expect(screen.getByTestId("state")).toHaveTextContent("true");
    act(() => { jest.advanceTimersByTime(1); });
    expect(screen.getByTestId("state")).toHaveTextContent("0|false");
  });

  it("shows no pull at all while disabled", async () => {
    const { onRefresh, root } = setup(() => false);
    touch(root, "touchstart", 100, 100);
    const move = touch(root, "touchmove", 100, 240);
    expect(screen.getByTestId("state")).toHaveTextContent("0|false");
    expect(move.defaultPrevented).toBe(false);
    touch(root, "touchend", 0, 0);
    await flush();
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
