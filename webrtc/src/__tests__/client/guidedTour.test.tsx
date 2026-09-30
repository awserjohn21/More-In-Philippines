import { render, screen, waitFor, fireEvent } from "@testing-library/react";

import GuidedTour from "../../components/Tour/GuidedTour";
import {
  stepsForRole,
  stepsPresentIn,
  isTourRole,
  type TourStep,
} from "../../components/Tour/tourSteps";
import api from "../../components/Utils/apiClient";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: jest.fn(() => "error"),
  extractApiErrorCode: jest.fn(() => undefined),
}));

let mockToken: string | null = "token";
jest.mock("../../components/States/AuthStates", () => ({
  __esModule: true,
  useTokenState: (sel: (s: { accessToken: string | null }) => unknown) =>
    sel({ accessToken: mockToken }),
}));

const mockApi = api as unknown as { get: jest.Mock; post: jest.Mock };

describe("choosing what the tour shows", () => {
  it("has content for every role the server can return", () => {
    for (const role of ["client", "lawyer", "paralegal"]) {
      expect(stepsForRole(role).length).toBeGreaterThan(0);
    }
  });

  it("has none for super_admin, which is deliberately excluded", () => {
    expect(stepsForRole("super_admin")).toHaveLength(0);
    expect(isTourRole("super_admin")).toBe(false);
  });

  it("rejects anything that is not a known role", () => {
    // The value comes off the wire, so a null or a typo must not open an empty tour.
    for (const v of [null, undefined, "", "admin", 7]) expect(isTourRole(v)).toBe(false);
  });

  describe("skipping steps whose anchor is missing", () => {
    const steps: TourStep[] = [
      { title: "no anchor", body: "always shown" },
      { anchor: "present", title: "anchored", body: "shown" },
      { anchor: "absent", title: "anchored", body: "skipped" },
    ];

    it("keeps unanchored steps and those whose element exists", () => {
      const root = document.createElement("div");
      root.innerHTML = '<button data-tour="present"></button>';
      expect(stepsPresentIn(steps, root).map((s) => s.title)).toEqual(["no anchor", "anchored"]);
    });

    it("never returns empty just because the page is unexpected", () => {
      // These tabs differ by role, approval state and viewport. A tour that stalls pointing at
      // nothing is worse than a shorter one.
      const bare = document.createElement("div");
      expect(stepsPresentIn(steps, bare)).toHaveLength(1);
    });
  });
});

describe("the tour component", () => {
  beforeEach(() => {
    mockToken = "token";
    jest.clearAllMocks();
    mockApi.post.mockResolvedValue({ data: {} });
  });

  it("asks nothing when nobody is signed in", () => {
    mockToken = null;
    render(<GuidedTour />);
    expect(mockApi.get).not.toHaveBeenCalled();
  });

  it("stays invisible when the server says no tour is owed", async () => {
    mockApi.get.mockResolvedValue({ data: { tour: null } });
    render(<GuidedTour />);
    await waitFor(() => expect(mockApi.get).toHaveBeenCalledWith("/api/account/tour"));
    expect(screen.queryByText("Welcome")).not.toBeInTheDocument();
  });

  it("does not take the app down when the check fails", async () => {
    // A tour is decoration; a network blip must not break the page it is mounted on.
    mockApi.get.mockRejectedValue(new Error("offline"));
    expect(() => render(<GuidedTour />)).not.toThrow();
    await waitFor(() => expect(mockApi.get).toHaveBeenCalled());
  });

  describe("once a tour is owed", () => {
    beforeEach(() => {
      jest.useFakeTimers();
      mockApi.get.mockResolvedValue({ data: { tour: "client" } });
    });
    afterEach(() => jest.useRealTimers());

    const open = async () => {
      render(<GuidedTour />);
      await waitFor(() => expect(mockApi.get).toHaveBeenCalled());
      jest.runAllTimers();
      await screen.findByText("Welcome");
    };

    it("shows the first step", async () => {
      await open();
      expect(screen.getByText("Welcome")).toBeInTheDocument();
    });

    it("records completion when skipped, so it never returns", async () => {
      // Finish-only would mean anyone who closes it gets it again forever.
      await open();
      fireEvent.click(screen.getByRole("button", { name: /skip/i }));
      expect(mockApi.post).toHaveBeenCalledWith("/api/account/tour/complete");
    });

    it("closes on skip", async () => {
      await open();
      fireEvent.click(screen.getByRole("button", { name: /skip/i }));
      await waitFor(() => expect(screen.queryByText("Welcome")).not.toBeInTheDocument());
    });
  });
});
