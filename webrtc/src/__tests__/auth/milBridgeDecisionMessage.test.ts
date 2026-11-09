import { requestAppDecisionMessage } from "../../components/Auth/milBridge";

const APP_ORIGINS = ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"];
const MESSAGE = { clientNpub: "npub1client", status: "approved" as const, lawyerId: 3, notes: null };

// jsdom is a top-level window. `top` cannot be redefined but `self` can, which is all the
// frame check reads; `parent` stays this window, so posts land on the spied `postMessage`.
function inAppFrame() {
  Object.defineProperty(window, "self", { value: {}, configurable: true });
}

function reply(data: unknown, origin = "tauri://localhost", source: Window | null = window) {
  window.dispatchEvent(new MessageEvent("message", { data, origin, source }));
}

describe("requestAppDecisionMessage", () => {
  let post: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    post = jest.spyOn(window, "postMessage").mockImplementation(() => {});
  });

  afterEach(() => {
    Object.defineProperty(window, "self", { value: window, configurable: true });
    jest.useRealTimers();
    post.mockRestore();
  });

  const postedId = () => (post.mock.calls[0][0] as { id: number }).id;

  it("is null outside the app's frame", () => {
    expect(requestAppDecisionMessage(MESSAGE, 1000)).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it("posts only the decision's fields, and only to the app's own origins", () => {
    inAppFrame();
    void requestAppDecisionMessage(MESSAGE, 1000);

    expect(post.mock.calls.map((c) => c[1])).toEqual(APP_ORIGINS);
    expect(post.mock.calls[0][0]).toEqual({ type: "vd-send-decision-message", id: postedId(), ...MESSAGE });
  });

  it("resolves with the app's answer to this request", async () => {
    inAppFrame();
    const result = requestAppDecisionMessage(MESSAGE, 1000);

    reply({ type: "vd-send-decision-message-result", id: postedId(), ok: true });

    await expect(result).resolves.toBe(true);
  });

  it("ignores an answer from a web page, another window or another request, then times out", async () => {
    inAppFrame();
    const result = requestAppDecisionMessage(MESSAGE, 1000);
    const id = postedId();

    reply({ type: "vd-send-decision-message-result", id, ok: true }, "https://evil.example");
    reply({ type: "vd-send-decision-message-result", id, ok: true }, "tauri://localhost", null);
    reply({ type: "vd-send-decision-message-result", id: id + 1, ok: true });
    jest.advanceTimersByTime(1000);

    await expect(result).resolves.toBe(false);
  });
});
