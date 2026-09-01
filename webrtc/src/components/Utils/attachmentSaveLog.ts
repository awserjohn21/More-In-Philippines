/**
 * Per-account, per-device record of which attachments the user has actually saved to disk.
 *
 * `AttachmentBubble`'s "Not saved" nudge previously lived only in component-local React state
 * (`saved`), so it reset on every reload even for a file the user genuinely already downloaded --
 * reappearing forever is a nag, not a nudge. Storing the *plaintext* sha256 (`plaintextSha256`,
 * not the ciphertext hash used for Blossom URLs/lifecycle status) leaks nothing beyond what the
 * user already holds: the file itself.
 *
 * `localStorage`, not IndexedDB: this is a small set of hashes, not bulk data, and it needs no
 * transactions -- matches the size/shape `localStorage` is meant for elsewhere in this app (e.g.
 * `lawyer_unread_messages`). Never throws: a private-mode/quota failure just means the nudge
 * reappears next reload, which is the same degraded behavior as before this module existed.
 */

function storageKey(npub: string): string {
	return `chat_saved_attachments::${npub}`;
}

function readSet(npub: string): Set<string> {
	try {
		const raw = localStorage.getItem(storageKey(npub));
		if (!raw) return new Set();
		const parsed = JSON.parse(raw) as unknown;
		return Array.isArray(parsed) ? new Set(parsed.filter((v): v is string => typeof v === "string")) : new Set();
	} catch {
		return new Set();
	}
}

export function isAttachmentSaved(npub: string, plaintextSha256: string): boolean {
	if (!npub || !plaintextSha256) return false;
	return readSet(npub).has(plaintextSha256);
}

export function markAttachmentSaved(npub: string, plaintextSha256: string): void {
	if (!npub || !plaintextSha256) return;
	try {
		const set = readSet(npub);
		set.add(plaintextSha256);
		localStorage.setItem(storageKey(npub), JSON.stringify(Array.from(set)));
	} catch {
		// Best-effort -- see module doc.
	}
}
