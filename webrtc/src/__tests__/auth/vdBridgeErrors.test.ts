import {
  answerVdErrorRequest,
  errorsForVd,
  isVdOrigin,
} from "../../components/Auth/vdBridge";
import { clearClientLogs, recordLog } from "../../components/ErrorHandling/clientLogBuffer";

const VD_ORIGINS = ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"];

const requestFrom = (origin: string, source: unknown): MessageEvent =>
  ({ data: { type: "vd-ad-errors-request" }, origin, source }) as unknown as MessageEvent;

describe("VD error-lines request", () => {
  beforeEach(() => {
    clearClientLogs();
    jest.restoreAllMocks();
  });

  it("errorsForVd keeps only error and fatal lines, oldest first", () => {
    recordLog("warn", "w1");
    recordLog("error", "e1");
    recordLog("fatal", "f1");
    recordLog("warn", "w2");
    recordLog("error", "e2");

    expect(errorsForVd()).toEqual(["e1", "f1", "e2"]);
  });

  it.each(VD_ORIGINS)("answers %s when asked by the parent", (origin) => {
    recordLog("warn", "w1");
    recordLog("error", "e1");
    const post = jest.spyOn(window, "postMessage").mockImplementation(() => {});

    expect(answerVdErrorRequest(requestFrom(origin, window.parent))).toBe(true);

    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith({ type: "vd-ad-errors", errors: ["e1"] }, { targetOrigin: origin });
  });

  it("ignores a request from another origin", () => {
    recordLog("error", "e1");
    const post = jest.spyOn(window, "postMessage").mockImplementation(() => {});

    expect(answerVdErrorRequest(requestFrom("https://evil.example", window.parent))).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });

  it("ignores a request whose source is not the parent window", () => {
    recordLog("error", "e1");
    const other = { postMessage: jest.fn() };

    expect(answerVdErrorRequest(requestFrom("tauri://localhost", other))).toBe(false);
    expect(other.postMessage).not.toHaveBeenCalled();
  });

  it("ignores messages that are not an errors request", () => {
    const post = jest.spyOn(window, "postMessage").mockImplementation(() => {});
    const ev = { data: { type: "vd-bridge-login" }, origin: "tauri://localhost", source: window.parent };

    expect(answerVdErrorRequest(ev as unknown as MessageEvent)).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });

  it("isVdOrigin accepts only the exact Tauri 2 origins", () => {
    VD_ORIGINS.forEach((o) => expect(isVdOrigin(o)).toBe(true));
    ["", "http://localhost", "tauri://localhost.evil.example", "https://evil.example/tauri.localhost"].forEach(
      (o) => expect(isVdOrigin(o)).toBe(false)
    );
  });
});
