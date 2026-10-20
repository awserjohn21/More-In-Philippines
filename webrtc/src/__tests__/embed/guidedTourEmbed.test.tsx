import { render } from "@testing-library/react";

import GuidedTour from "../../components/Tour/GuidedTour";
import api from "../../components/Utils/apiClient";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: jest.fn(() => "error"),
  extractApiErrorCode: jest.fn(() => undefined),
}));
jest.mock("../../components/States/AuthStates", () => ({
  __esModule: true,
  useTokenState: (sel: (s: { accessToken: string | null }) => unknown) => sel({ accessToken: "token" }),
}));

const mockApi = api as unknown as { get: jest.Mock };

describe("GuidedTour inside the embed", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockApi.get.mockResolvedValue({ data: { tour: null } });
  });
  afterEach(() => window.history.pushState({}, "", "/"));

  it("never asks the server for a tour on an embed path", () => {
    window.history.pushState({}, "", "/app/admin/dashboard");
    render(<GuidedTour />);
    expect(mockApi.get).not.toHaveBeenCalled();
  });

  it("still asks on a normal path", () => {
    window.history.pushState({}, "", "/admin/dashboard");
    render(<GuidedTour />);
    expect(mockApi.get).toHaveBeenCalledWith("/api/account/tour");
  });
});
