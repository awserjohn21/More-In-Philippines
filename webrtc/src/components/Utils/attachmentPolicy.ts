/**
 * Chat attachment size/type policy (AD-101 M4, "Policy" section of the plan).
 *
 * `mdk-core`'s MIME allowlist (`SUPPORTED_MIME_TYPES`) covers jpeg/png/pdf/txt/mp4 but has no
 * Office/OpenDocument entries, so those go through its `application/octet-stream` escape hatch
 * -- which skips mdk's own byte-sniffing entirely and hands validation back to us. Everything
 * in this file exists to do that validation, plus the size caps the plan settled on (25 MB
 * default, 50 MB for mp4 -- video is the one type where 25 MB is unreasonably small).
 */

export const MAX_BYTES_DEFAULT = 25 * 1024 * 1024;
export const MAX_BYTES_VIDEO = 50 * 1024 * 1024;

/** Extension -> the MIME string passed to `encryptAttachment`. Office/OpenDocument types map to
 * the escape hatch, not their real MIME, since mdk would otherwise reject them outright. */
const EXTENSION_TO_MIME: Record<string, string> = {
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	png: "image/png",
	pdf: "application/pdf",
	txt: "text/plain",
	mp4: "video/mp4",
	docx: "application/octet-stream",
	xlsx: "application/octet-stream",
	xls: "application/octet-stream",
	pptx: "application/octet-stream",
	odt: "application/octet-stream",
};

/** Extensions using mdk's escape hatch -- these need our own magic-byte check since mdk performs none. */
const OFFICE_EXTENSIONS = new Set(["docx", "xlsx", "xls", "pptx", "odt"]);

function extensionOf(filename: string): string {
	const idx = filename.lastIndexOf(".");
	return idx === -1 ? "" : filename.slice(idx + 1).toLowerCase();
}

function startsWithBytes(bytes: Uint8Array, signature: number[]): boolean {
	return signature.every((b, i) => bytes[i] === b);
}

export type AttachmentTypeCheck =
	| { ok: true; mime: string; maxBytes: number }
	| { ok: false; reason: string };

/**
 * Resolves the extension against the allowed-type list, validates Office/OpenDocument
 * containers by magic bytes (docx/xlsx/pptx/odt are ZIP, `PK\x03\x04`; legacy `.xls` is OLE2,
 * `D0 CF 11 E0 A1 B1 1A E1`), and checks the size cap for that type. Runs entirely client-side,
 * before any encryption or upload starts, so a bad file is refused instantly.
 */
export function resolveAttachmentType(filename: string, bytes: Uint8Array): AttachmentTypeCheck {
	const ext = extensionOf(filename);
	const mime = EXTENSION_TO_MIME[ext];
	if (!mime) {
		return { ok: false, reason: `"${ext ? `.${ext}` : filename}" isn't a supported file type.` };
	}

	if (OFFICE_EXTENSIONS.has(ext)) {
		const isZip = startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]);
		const isOle2 = startsWithBytes(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
		const validContainer = ext === "xls" ? isOle2 : isZip;
		if (!validContainer) {
			return { ok: false, reason: `This file's contents don't look like a real .${ext} document.` };
		}
	}

	const maxBytes = ext === "mp4" ? MAX_BYTES_VIDEO : MAX_BYTES_DEFAULT;
	if (bytes.byteLength > maxBytes) {
		return { ok: false, reason: `File is too large (max ${Math.round(maxBytes / (1024 * 1024))} MB).` };
	}

	return { ok: true, mime, maxBytes };
}

/** Comma-separated `accept` attribute value for the file input, derived from the same list. */
export const ATTACHMENT_ACCEPT = Object.keys(EXTENSION_TO_MIME)
	.map((ext) => `.${ext}`)
	.join(",");

/** For M4's icon-selection rule: Office/OpenDocument files are uploaded as `application/octet-stream` (an authenticated MIME that can't carry the real type), so the icon must come from the filename extension instead -- safe because the filename is in the AEAD's AAD and therefore tamper-evident. */
export function isOfficeExtension(filename: string): boolean {
	return OFFICE_EXTENSIONS.has(extensionOf(filename));
}

export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}