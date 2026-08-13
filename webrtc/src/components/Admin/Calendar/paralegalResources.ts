import api from "../../Utils/apiClient";

interface ParalegalResourceResponse {
  id: number;
  npub: string;
}

/**
 * Fetches the list of active paralegals to use as resources in the Host's "Paralegals"
 * resource-timeline view. Mirrors `fetchLawyerResources` exactly.
 */
export async function fetchParalegalResources(): Promise<{ id: string; title: string }[]> {
  try {
    const { data: paralegals } = await api.get<ParalegalResourceResponse[]>(
      "/db_api/admin/schedule/paralegal_resources"
    );

    return paralegals.map((paralegal) => ({
      id: String(paralegal.id),
      title: `${paralegal.npub.slice(0, 11)}...`,
    }));
  } catch (err) {
    console.error("[paralegalResources] Failed to fetch paralegal resources:", err);
    throw err;
  }
}