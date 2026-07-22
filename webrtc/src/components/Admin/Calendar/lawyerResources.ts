import api from "../../Utils/apiClient";

interface LawyerResourceResponse {
  id: number;
  npub: string;
}

/**
 * Fetches the list of approved lawyers to use as resources in the resource-timeline view.
 * Returns lawyer id + a truncated npub as the display label (names come from Nostr profiles,
 * fetched separately by the UI component if needed).
 */
export async function fetchLawyerResources(): Promise<{ id: string; title: string }[]> {
  try {
    const { data: lawyers } = await api.get<LawyerResourceResponse[]>("/db_api/lawyers/resources");

    return lawyers.map((lawyer) => ({
      id: String(lawyer.id),
      title: `${lawyer.npub.slice(0, 11)}...`, // Truncated npub label
    }));
  } catch (err) {
    console.error("[lawyerResources] Failed to fetch lawyer resources:", err);
    throw err;
  }
}
