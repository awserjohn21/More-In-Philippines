import { render, screen, fireEvent } from "@testing-library/react";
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

  it("links to the privacy notice with a plain anchor", () => {
    render(<CookieConsent />);
    const link = screen.getByRole("link", { name: /privacy notice/i });
    expect(link).toHaveAttribute("href", "/privacy");
  });

  it("offers both answers with equal weight, declining listed first", () => {
    render(<CookieConsent />);
    const buttons = screen.getAllByRole("button");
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
