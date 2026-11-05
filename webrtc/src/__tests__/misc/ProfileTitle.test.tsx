// The tab title names the Profile sub-tab being shown.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import Profile from "../../components/ProfileSettings/Profile";
import api from "../../components/Utils/apiClient";
import { useUnreadTitleCount } from "../../components/Chat/unreadTitle";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
  __esModule: true,
  convertToHex: jest.fn(() => "deadbeef"),
  fetchMetadata: jest.fn(() => Promise.resolve(null)),
  sanitizeBio: (s: unknown) => String(s ?? ""),
}));
jest.mock("../../components/Utils/VerifiedBadge", () => ({ __esModule: true, default: () => null }));
jest.mock("../../components/ProfileSettings/components/Account", () => ({ __esModule: true, default: () => null }));
jest.mock("../../components/ProfileSettings/components/NostrSettings", () => ({ __esModule: true, default: () => null }));
jest.mock("../../components/ProfileSettings/components/Wallet", () => ({ __esModule: true, default: () => null }));
jest.mock("../../components/ProfileSettings/components/AffidavitStatus", () => ({ __esModule: true, default: () => null }));
jest.mock("../../components/ProfileSettings/components/ProfileBadge", () => ({ __esModule: true, default: () => null }));

const mockedGet = api.get as jest.Mock;

function renderProfile(state?: unknown) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: "/profile", state }]}>
      <Profile />
    </MemoryRouter>,
  );
}

const label = () => useUnreadTitleCount.getState().label;

beforeEach(() => {
  mockedGet.mockResolvedValue({ data: { user: { role: "lawyer", approval_status: "approved", npub: "npub1test" } } });
});
afterEach(() => useUnreadTitleCount.setState({ unread: 0, label: null }));

describe("Profile tab title", () => {
  it("starts on Account", () => {
    renderProfile();
    expect(label()).toBe("Profile - Account");
  });

  it.each([
    ["Nostr Settings", "Profile - Nostr Settings"],
    ["Wallet", "Profile - Wallet"],
  ])("follows the %s tab", (tabName, expected) => {
    renderProfile();
    fireEvent.click(screen.getByRole("tab", { name: tabName }));
    expect(label()).toBe(expected);
  });

  it("follows the Badge and Verification tabs a lawyer has", async () => {
    renderProfile();
    fireEvent.click(await screen.findByRole("tab", { name: "Badge" }));
    expect(label()).toBe("Profile - Badge");
    fireEvent.click(screen.getByRole("tab", { name: "Verification" }));
    expect(label()).toBe("Profile - Verification");
  });

  it("opens on Verification when a lawyer is sent there to verify", async () => {
    renderProfile({ openVerificationTab: true });
    await waitFor(() => expect(label()).toBe("Profile - Verification"));
  });

  it("clears when the user leaves the page", () => {
    const { unmount } = renderProfile();
    unmount();
    expect(label()).toBeNull();
  });
});
