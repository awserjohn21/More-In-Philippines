import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import CookieConsent from "../../components/Legal/CookieConsent";

/**
 * Rendered with NO Router on purpose.
 *
 * `main.tsx` mounts this banner beside `<Routes />`, and `<Routes />` is where the Router
 * itself lives -- so at runtime there is no router context here. A react-router `Link` in this
 * component throws "Cannot destructure property 'basename'", which happens during the root
 * render and so white-screens the entire application, not just the banner.
 *
 * Wrapping these tests in a MemoryRouter would supply the context production does not have and
 * hide exactly that bug, which is why none of them do.
 */
describe("CookieConsent", () => {
  beforeEach(() => localStorage.clear());

  it("renders outside a Router, as it is actually mounted", () => {
    expect(() => render(<CookieConsent />)).not.toThrow();
    expect(screen.getByRole("region", { name: /storage and privacy/i })).toBeInTheDocument();
  });

  it("opens the notice in a dialog rather than navigating away", () => {
    render(<CookieConsent />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /read the privacy notice/i }));

    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    // Content actually rendered, not just an empty shell.
    expect(within(dialog).getByText(/your private key is never sent/i)).toBeInTheDocument();
  });

  it("closes the notice and leaves the banner still answerable", async () => {
    // The dialog is modal, so the banner underneath is aria-hidden while it is open -- the
    // answer buttons are genuinely unreachable until the notice is dismissed, which is the
    // behaviour we want. Reading the policy must not cost you the choice.
    render(<CookieConsent />);
    fireEvent.click(screen.getByRole("button", { name: /read the privacy notice/i }));
    fireEvent.click(screen.getByRole("button", { name: /close privacy notice/i }));

    // awaited: MUI unmounts the dialog after its close transition, not synchronously.
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: /decline/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /allow/i })).toBeInTheDocument();
  });

  it("offers both answers with equal weight, declining listed first", () => {
    render(<CookieConsent />);
    const buttons = screen
      .getAllByRole("button")
      .filter((b) => /decline|allow/i.test(b.textContent ?? ""));
    expect(buttons[0]).toHaveTextContent(/decline/i);
    expect(buttons[1]).toHaveTextContent(/allow/i);
  });

  it("stays dismissed once answered", () => {
    const { unmount } = render(<CookieConsent />);
    fireEvent.click(screen.getByRole("button", { name: /decline/i }));
    expect(screen.queryByRole("region", { name: /storage and privacy/i })).not.toBeInTheDocument();

    unmount();
    render(<CookieConsent />);
    expect(screen.queryByRole("region", { name: /storage and privacy/i })).not.toBeInTheDocument();
  });

  it("deletes diagnostics already collected when declined", () => {
    localStorage.setItem("adVideoStats", "1");
    render(<CookieConsent />);
    fireEvent.click(screen.getByRole("button", { name: /decline/i }));
    expect(localStorage.getItem("adVideoStats")).toBeNull();
  });
});
