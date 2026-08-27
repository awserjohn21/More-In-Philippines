import type { ChatAttachment, ChatMessage } from "./chatSocket";
import { ciphertextHashFromUrl } from "./blossomBlob";

/**
 * The chat-attachment recovery/archive panel (AD-101 Phase 6) is a client-side join, not a
 * server list: `GET /api/chat/conversations/{id}/attachments` (`useConversationAttachments`)
 * returns only what the `blobs` table actually knows -- sha256, size, and lifecycle timestamps.
 * It cannot return filenames or real MIME types (`record_blob` stores
 * `'application/octet-stream'`; the real values live only inside the MLS-encrypted `imeta` tag,
 * which the server never sees). So this module joins that status map against the client's own
 * decrypted message history, keyed on the *ciphertext* sha256 (`ciphertextHashFromUrl`, not
 * `ChatAttachment.plaintextSha256` -- confusing the two is the easiest bug to make here).
 */

/** One row of `GET /api/chat/conversations/{id}/attachments`'s `blobs` array. */
export interface BlobStatus {
	sha256: string;
	size_bytes: number;
	uploaded_at: string;
	last_accessed_at: string;
	withdrawn_at: string | null;
	/** `null` once withdrawn -- see `attachment_lifecycle::LifecycleConfig::projected_dates`. */
	withdraws_at: string | null;
	/** `null` while still live. */
	erases_at: string | null;
}

/** The full response shape from the attachments-status endpoint. */
export interface ConversationAttachmentsResponse {
	conversation_id: number;
	/** Server clock, for age-comparing against -- never compare against the browser's `Date.now()`,
	 * a skewed device would mislabel a still-mirroring blob as permanently erased. */
	server_now: string;
	withdrawal_after_secs: number;
	erasure_after_secs: number;
	blobs: BlobStatus[];
}

export type ArchiveRowState = "available" | "withdrawn" | "erased" | "unavailable";

export interface ArchiveRow {
	attachment: ChatAttachment;
	messageId: ChatMessage["id"];
	messageCreatedAt: string;
	sentByMe: boolean;
	ciphertextSha: string;
	state: ArchiveRowState;
	/** Present for `available` and `withdrawn` only -- the server actually has a row. */
	status?: BlobStatus;
	/** `available` only, rounded against `server_now`. */
	expiresInDays?: number;
	/** `withdrawn` only, = `status.erases_at`. */
	restorableUntil?: string;
}

/** Whole-day rounding against the server's clock, shared by the panel and the bubble's expiry
 * chip so both surfaces agree on "N days" for the same timestamp. */
export function daysUntil(target: string, from: string): number {
	const ms = new Date(target).getTime() - new Date(from).getTime();
	return Math.ceil(ms / (24 * 60 * 60 * 1000));
}

/**
 * Joins one conversation's decrypted message history against its lifecycle status map.
 *
 * A missing status row does **not** simply mean "erased" -- it also happens when an M8 mirror
 * hasn't landed yet (`uploadAttachmentBlob` returns a *predicted* URL before the mirror
 * completes) or when the uploader's account was deleted (`blobs.uploader_user_id` is
 * `ON DELETE CASCADE`, which removes the row without touching storage). Only claim "erased" once
 * enough time has physically passed for the sweeper to have withdrawn *and* erased it --
 * otherwise this would falsely tell a user their file is gone forever. If the status fetch
 * itself failed (`status === null`), every row is `unavailable` and none is labelled erased.
 *
 * Deduplicates by ciphertext sha (the same file can be forwarded/appear more than once), keeping
 * the earliest message so `expiresInDays`/erasure-age math is always the conservative reading.
 */
export function buildArchiveRows(
	messages: ChatMessage[],
	status: ConversationAttachmentsResponse | null,
	resolvedPeerId: string | number | null,
): ArchiveRow[] {
	const statusBySha = new Map((status?.blobs ?? []).map((b) => [b.sha256, b]));
	const totalLifecycleSecs = status ? status.withdrawal_after_secs + status.erasure_after_secs : null;
	const serverNow = status?.server_now ?? new Date().toISOString();

	const bySha = new Map<string, ArchiveRow>();

	for (const msg of messages) {
		if (!msg.attachments || msg.attachments.length === 0) continue;
		const sentByMe = resolvedPeerId !== null ? msg.sender_user_id !== resolvedPeerId : true;

		for (const attachment of msg.attachments) {
			const ciphertextSha = ciphertextHashFromUrl(attachment.url);
			const existing = bySha.get(ciphertextSha);
			if (existing && new Date(existing.messageCreatedAt) <= new Date(msg.created_at)) {
				continue; // keep the earliest occurrence
			}

			const blobStatus = statusBySha.get(ciphertextSha);
			let state: ArchiveRowState;
			let expiresInDays: number | undefined;
			let restorableUntil: string | undefined;

			if (blobStatus && !blobStatus.withdrawn_at) {
				state = "available";
				if (blobStatus.withdraws_at) {
					expiresInDays = daysUntil(blobStatus.withdraws_at, serverNow);
				}
			} else if (blobStatus && blobStatus.withdrawn_at) {
				state = "withdrawn";
				restorableUntil = blobStatus.erases_at ?? undefined;
			} else {
				const msgAgeSecs = (new Date(serverNow).getTime() - new Date(msg.created_at).getTime()) / 1000;
				state = totalLifecycleSecs !== null && msgAgeSecs > totalLifecycleSecs ? "erased" : "unavailable";
			}

			bySha.set(ciphertextSha, {
				attachment,
				messageId: msg.id,
				messageCreatedAt: msg.created_at,
				sentByMe,
				ciphertextSha,
				state,
				status: blobStatus,
				expiresInDays,
				restorableUntil,
			});
		}
	}

	return Array.from(bySha.values()).sort(
		(a, b) => new Date(b.messageCreatedAt).getTime() - new Date(a.messageCreatedAt).getTime(),
	);
}
