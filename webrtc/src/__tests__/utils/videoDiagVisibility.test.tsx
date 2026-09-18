import { render, screen, fireEvent } from "@testing-library/react";
import VideoDiagPanel from "../../components/Video/VideoDiagPanel";
import {
  useDiagPanelToggle,
  setDiagPanelHidden,
} from "../../components/Video/videoDiagVisibility";

/**
 * The bug these cover: the panel's X persisted its dismissal to localStorage, and the only way
 * back was `__videoDiagShow()` in the console. For a field test run by participants without
 * DevTools open, that made a single accidental click permanent — across reloads, because the
 * dismissal outlived the page.
 *
 * So the load-bearing assertion is not "a button toggles a panel", it is that a dismissal
 * *already persisted from an earlier session* is still recoverable from the UI alone.
 */

// sessionDiagnostics (reached via VideoDiagPanel) pulls in appVersion, whose `import.meta.env`
// Jest's CommonJS runtime cannot parse. Same stub the sessionDiagnostics suite uses.
jest.mock("../../components/ErrorHandling/appVersion", () => ({
  getAppVersion: () => "test-version",
}));

const HIDDEN_KEY = "adVideoDiagHidden";
const PANEL_TITLE = "Connection Diagnostics";
const PANEL_X_LABEL = "Hide diagnostics panel";

/** Stands in for VideoConference's control bar. What matters is only that it drives the panel
 *  through the same shared store the real button uses, not that it looks like it. */
function Harness() {
  const { visible, toggle } = useDiagPanelToggle();
  return (
    <>
      <button onClick={toggle}>{visible ? "Hide diagnostics" : "Show diagnostics"}</button>
      <VideoDiagPanel />
    </>
  );
}

describe("VideoDiagPanel visibility", () => {
  beforeEach(() => {
    // The store's flag is module-level, so it survives between tests in this file even though
    // the global setup clears localStorage. Reset it explicitly.
    setDiagPanelHidden(false);
    localStorage.clear();
  });

  it("renders by default, since the field test wants every participant to see their tier", () => {
    render(<Harness />);
    expect(screen.getByText(PANEL_TITLE)).toBeInTheDocument();
  });

  it("hides and persists the dismissal when the panel's own X is clicked", () => {
    render(<Harness />);
    fireEvent.click(screen.getByLabelText(PANEL_X_LABEL));

    expect(screen.queryByText(PANEL_TITLE)).not.toBeInTheDocument();
    expect(localStorage.getItem(HIDDEN_KEY)).toBe("1");
  });

  it("brings the panel back from the control bar after the X dismissed it", () => {
    render(<Harness />);
    fireEvent.click(screen.getByLabelText(PANEL_X_LABEL));
    expect(screen.queryByText(PANEL_TITLE)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show diagnostics" }));

    expect(screen.getByText(PANEL_TITLE)).toBeInTheDocument();
    // Cleared, not left at "1" — otherwise the next reload would hide it again despite the
    // participant having explicitly asked for it back.
    expect(localStorage.getItem(HIDDEN_KEY)).toBeNull();
  });

  it("keeps the control-bar label in step with a dismissal made from the panel itself", () => {
    render(<Harness />);
    expect(screen.getByRole("button", { name: "Hide diagnostics" })).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(PANEL_X_LABEL));

    expect(screen.getByRole("button", { name: "Show diagnostics" })).toBeInTheDocument();
  });

  it("round-trips from the control bar alone", () => {
    render(<Harness />);
    const toggle = () => screen.getByRole("button", { name: /diagnostics$/ });

    fireEvent.click(toggle());
    expect(screen.queryByText(PANEL_TITLE)).not.toBeInTheDocument();

    fireEvent.click(toggle());
    expect(screen.getByText(PANEL_TITLE)).toBeInTheDocument();
  });

  it("recovers a dismissal persisted by an EARLIER session — the reported bug", async () => {
    // The store reads localStorage once, at import time, so "was dismissed before this page
    // loaded" can only be staged by seeding storage and then re-importing the module.
    localStorage.setItem(HIDDEN_KEY, "1");

    // Asserted against the store directly rather than through a rendered hook: isolateModules
    // hands the fresh copy its own React too, and hooks from a second React instance have no
    // dispatcher. The store's plain getter carries the same guarantee without that hazard.
    await jest.isolateModulesAsync(async () => {
      const store = await import("../../components/Video/videoDiagVisibility");

      // Starts hidden: the flag outlived the previous page.
      expect(store.isDiagPanelHidden()).toBe(true);

      store.setDiagPanelHidden(false); // what the control-bar button does

      expect(store.isDiagPanelHidden()).toBe(false);
      expect(localStorage.getItem(HIDDEN_KEY)).toBeNull();
    });
  });

  it("survives blocked storage rather than taking the panel down with it", () => {
    const setItem = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("private mode");
    });
    try {
      render(<Harness />);
      fireEvent.click(screen.getByLabelText(PANEL_X_LABEL));

      // The dismissal could not be persisted, but it must still take effect for this session.
      expect(screen.queryByText(PANEL_TITLE)).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Show diagnostics" }));
      expect(screen.getByText(PANEL_TITLE)).toBeInTheDocument();
    } finally {
      setItem.mockRestore();
    }
  });
});
