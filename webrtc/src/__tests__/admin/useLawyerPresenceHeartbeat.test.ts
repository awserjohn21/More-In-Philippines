import { act, renderHook } from "@testing-library/react";

import { useLawyerPresenceHeartbeat } from "../../components/Admin/useLawyerPresenceHeartbeat";
import api from "../../components/Utils/apiClient";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { post: jest.fn() },
  extractApiError: jest.fn(() => "error"),
}));

const post = (api as unknown as { post: jest.Mock }).post;

const setVisibility = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
};

describe("useLawyerPresenceHeartbeat", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    post.mockReset();
    post.mockResolvedValue({ data: { waiting: [{ display_name: "Ana" }] } });
    setVisibility("visible");
  });
  afterEach(() => jest.useRealTimers());

  it("pings on mount and returns who is waiting", async () => {
    const { result } = renderHook(() => useLawyerPresenceHeartbeat(true));
    await act(async () => {});

    expect(post).toHaveBeenCalledWith("/api/presence/heartbeat");
    expect(result.current.waiting).toEqual(["Ana"]);
  });

  it("pings again every 60 seconds", async () => {
    renderHook(() => useLawyerPresenceHeartbeat(true));
    await act(async () => {});
    await act(async () => {
      jest.advanceTimersByTime(60_000);
    });

    expect(post).toHaveBeenCalledTimes(2);
  });

  it("does not ping while the tab is hidden, and pings at once when it shows again", async () => {
    renderHook(() => useLawyerPresenceHeartbeat(true));
    await act(async () => {});
    post.mockClear();

    await act(async () => {
      setVisibility("hidden");
      jest.advanceTimersByTime(180_000);
    });
    expect(post).not.toHaveBeenCalled();

    await act(async () => {
      setVisibility("visible");
    });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("does nothing when disabled", async () => {
    renderHook(() => useLawyerPresenceHeartbeat(false));
    await act(async () => {
      jest.advanceTimersByTime(120_000);
    });

    expect(post).not.toHaveBeenCalled();
  });

  it("swallows a failed ping", async () => {
    post.mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() => useLawyerPresenceHeartbeat(true));
    await act(async () => {});

    expect(result.current.waiting).toEqual([]);
  });
});
