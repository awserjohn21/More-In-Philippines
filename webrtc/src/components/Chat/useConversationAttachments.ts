import { useCallback, useEffect, useState } from "react";
import api, { extractApiError } from "../Utils/apiClient";
import type { ConversationAttachmentsResponse } from "../Utils/attachmentArchive";

/**
 * Fetches and holds the lifecycle status of every attachment in one conversation
 * (`GET /api/chat/conversations/{id}/attachments`, AD-101 Phase 6 recovery panel). One instance
 * per container (`LawyerMessages`/`ClientMessages`), shared by the header's withdrawn-count badge
 * and the archive panel, so opening the panel doesn't trigger a second fetch.
 *
 * Does NOT poll -- the lifecycle moves on a 7-day/6-month scale, so refetching on conversation
 * change plus an explicit `refresh()` (e.g. after a restore) is more than enough. JWT auth and
 * the `{error, code, details}` contract come for free via the shared `api` client.
 */
export function useConversationAttachments(conversationId: number | null) {
	const [status, setStatus] = useState<ConversationAttachmentsResponse | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const refresh = useCallback(async () => {
		if (conversationId === null) {
			setStatus(null);
			return;
		}
		setLoading(true);
		setError(null);
		try {
			const resp = await api.get<ConversationAttachmentsResponse>(
				`/api/chat/conversations/${conversationId}/attachments`,
			);
			setStatus(resp.data);
		} catch (e) {
			setError(extractApiError(e));
		} finally {
			setLoading(false);
		}
	}, [conversationId]);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	const withdrawnCount = status?.blobs.filter((b) => b.withdrawn_at !== null).length ?? 0;

	return { status, loading, error, refresh, withdrawnCount };
}
