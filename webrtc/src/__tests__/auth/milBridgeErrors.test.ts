import {
  answerAppErrorRequest,
  bridgeErrorReply,
  errorsForVd,
  isAppOrigin,
} from "../../components/Auth/milBridge";
import { clearClientLogs, recordLog } from "../../components/ErrorHandling/clientLogBuffer";

const APP_ORIGINS = ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"];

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

  it.each(APP_ORIGINS)("answers %s when asked by the parent", (origin) => {
    recordLog("warn", "w1");
    recordLog("error", "e1");
    const post = jest.spyOn(window, "postMessage").mockImplementation(() => {});

    expect(answerAppErrorRequest(requestFrom(origin, window.parent))).toBe(true);

    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith({ type: "vd-ad-errors", errors: ["e1"] }, { targetOrigin: origin });
  });

  it("ignores a request from another origin", () => {
    recordLog("error", "e1");
    const post = jest.spyOn(window, "postMessage").mockImplementation(() => {});

    expect(answerAppErrorRequest(requestFrom("https://evil.example", window.parent))).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });

  it("ignores a request whose source is not the parent window", () => {
    recordLog("error", "e1");
    const other = { postMessage: jest.fn() };

    expect(answerAppErrorRequest(requestFrom("tauri://localhost", other))).toBe(false);
    expect(other.postMessage).not.toHaveBeenCalled();
  });

  it("ignores messages that are not an errors request", () => {
    const post = jest.spyOn(window, "postMessage").mockImplementation(() => {});
    const ev = { data: { type: "vd-bridge-login" }, origin: "tauri://localhost", source: window.parent };

    expect(answerAppErrorRequest(ev as unknown as MessageEvent)).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });

  it("isAppOrigin accepts only the exact Tauri 2 origins", () => {
    APP_ORIGINS.forEach((o) => expect(isAppOrigin(o)).toBe(true));
    ["", "http://localhost", "tauri://localhost.evil.example", "https://evil.example/tauri.localhost"].forEach(
      (o) => expect(isAppOrigin(o)).toBe(false)
    );
  });
});

describe("bridgeErrorReply", () => {
  const axiosError = (data: unknown) => ({
    message: "Request failed with status code 404",
    response: { data },
  });

  it("returns the server's sentence and code from an ApiError body", () => {
    expect(
      bridgeErrorReply(axiosError({ error: "This key isn't registered on MoreInLaw", code: "USER_NOT_FOUND" }))
    ).toEqual({ detail: "This key isn't registered on MoreInLaw", code: "USER_NOT_FOUND" });
  });

  it("falls back to a message field, then to the error's own message", () => {
    expect(bridgeErrorReply(axiosError({ message: "old shape" }))).toEqual({
      detail: "old shape",
      code: undefined,
    });
    expect(bridgeErrorReply(axiosError({}))).toEqual({
      detail: "Request failed with status code 404",
      code: undefined,
    });
  });

  it("has a last-resort sentence for something that is not an error", () => {
    expect(bridgeErrorReply(undefined)).toEqual({ detail: "bridge login failed", code: undefined });
  });
});
