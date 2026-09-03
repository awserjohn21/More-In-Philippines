import { useCallback, useRef, useState } from "react";
import { restoreAttachment } from "../Utils/blossomBlob";
import { getNamespacedAccountInfo } from "../Utils/AuthContext";
import { CHAT_BLOSSOM_URL } from "../../config/api";

/**
 * Self-service restore of one or more lifecycle-withdrawn attachments (AD-101 Phase 6). Owns the
 * nsec lookup, the `restoreAttachment` call, and per-hash in-flight/error state -- keyed by
 * ciphertext sha so one hook instance can drive a whole archive panel's Restore-all as well as a
 * single `AttachmentBubble`'s button, without either caller re-implementing the nsec lookup.
 *
 * Deliberately does NOT own "what to reload afterwards": a bubble re-decrypts and repaints its
 * canvas, a panel row just refetches the status map. `restore()` returns a boolean rather than
 * throwing, so callers stay branch-shaped instead of try/catch-shaped -- read `errorFor(sha)` for
 * the message on failure.
 */
export function useAttachmentRestore() {
	const [inFlight, setInFlight] = useState<Set<string>>(new Set());
	const errorsRef = useRef<Map<string, string>>(new Map());
	// Bumped on every error mutation so components re-render -- errorsRef itself is a plain Map
	// (no React state) because we only need to force a re-render, not re-derive from its contents.
	const [, setErrorTick] = useState(0);

	const restore = useCallback(async (ciphertextSha: string): Promise<boolean> => {
		setInFlight((prev) => new Set(prev).add(ciphertextSha));
		errorsRef.current.delete(ciphertextSha);
		try {
			const accountInfo = getNamespacedAccountInfo();
			const nsec = accountInfo.nsec as string | undefined;
			if (!nsec) {
				throw new Error("Sign in with your private key to restore attachments");
			}
			await restoreAttachment(ciphertextSha, CHAT_BLOSSOM_URL, nsec);
			return true;
		} catch (e) {
			errorsRef.current.set(ciphertextSha, e instanceof Error ? e.message : "Failed to restore this attachment");
			setErrorTick((t) => t + 1);
			return false;
		} finally {
			setInFlight((prev) => {
				const next = new Set(prev);
				next.delete(ciphertextSha);
				return next;
			});
		}
	}, []);

	const isRestoring = useCallback((sha: string) => inFlight.has(sha), [inFlight]);
	const errorFor = useCallback((sha: string) => errorsRef.current.get(sha) ?? null, []);
	const clearError = useCallback((sha: string) => {
		errorsRef.current.delete(sha);
		setErrorTick((t) => t + 1);
	}, []);

	return { restore, isRestoring, errorFor, clearError };
}
