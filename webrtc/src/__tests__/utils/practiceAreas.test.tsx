/**
 * The practice-area vocabulary is one fetch shared by every picker and filter. What is worth
 * protecting is that sharing: one request per page load however many components ask, and a
 * failure that does not leave every later caller stuck with an empty list.
 */

import { renderHook, waitFor } from "@testing-library/react";
import api from "../../components/Utils/apiClient";
import {
  fetchPracticeAreas,
  resetPracticeAreasCache,
  usePracticeAreas,
} from "../../components/Utils/practiceAreas";
import { PRACTICE_AREAS_FIXTURE } from "../../test/practiceAreasFixture";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));

const mockGet = api.get as jest.Mock;

describe("practice-area vocabulary", () => {
  beforeEach(() => {
    mockGet.mockReset();
    resetPracticeAreasCache();
  });

  it("asks the public vocabulary endpoint", async () => {
    mockGet.mockResolvedValue({ data: PRACTICE_AREAS_FIXTURE });

    await expect(fetchPracticeAreas()).resolves.toEqual(PRACTICE_AREAS_FIXTURE);
    expect(mockGet).toHaveBeenCalledWith("/db_api/practice_areas");
  });

  it("makes one request however many callers ask", async () => {
    mockGet.mockResolvedValue({ data: PRACTICE_AREAS_FIXTURE });

    await Promise.all([fetchPracticeAreas(), fetchPracticeAreas(), fetchPracticeAreas()]);
    await fetchPracticeAreas();

    expect(mockGet).toHaveBeenCalledTimes(1);
  });

  it("does not cache a failure: the next caller retries", async () => {
    mockGet.mockRejectedValueOnce(new Error("network down"));
    await expect(fetchPracticeAreas()).rejects.toThrow("network down");

    mockGet.mockResolvedValueOnce({ data: ["Litigation"] });
    await expect(fetchPracticeAreas()).resolves.toEqual(["Litigation"]);
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it("treats a malformed body as an empty vocabulary instead of crashing a picker", async () => {
    mockGet.mockResolvedValue({ data: { error: "nope" } });
    await expect(fetchPracticeAreas()).resolves.toEqual([]);
  });

  it("drops entries that are not strings", async () => {
    mockGet.mockResolvedValue({ data: ["Litigation", 7, null, "Immigration"] });
    await expect(fetchPracticeAreas()).resolves.toEqual(["Litigation", "Immigration"]);
  });

  describe("usePracticeAreas", () => {
    it("starts loading, then exposes the areas", async () => {
      mockGet.mockResolvedValue({ data: PRACTICE_AREAS_FIXTURE });
      const { result } = renderHook(() => usePracticeAreas());

      expect(result.current.loading).toBe(true);
      expect(result.current.areas).toEqual([]);

      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.areas).toEqual(PRACTICE_AREAS_FIXTURE);
      expect(result.current.error).toBe(false);
    });

    it("reports a failure without throwing, leaving the list empty", async () => {
      jest.spyOn(console, "warn").mockImplementation(() => {});
      mockGet.mockRejectedValue(new Error("boom"));
      const { result } = renderHook(() => usePracticeAreas());

      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.error).toBe(true);
      expect(result.current.areas).toEqual([]);
    });
  });
});
