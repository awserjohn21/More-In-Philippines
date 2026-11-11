import { saveInApp } from "../Auth/milBridge";

/**
 * Saving a generated file, in one place instead of the seven hand-written copies.
 *
 * Still inline elsewhere: QuillEditor, AttachmentBubble, ProfileBadge,
 * affidavitGeneration (that one never revokes its URL).
 */

/** The anchor must be in the document — Firefox ignores a detached one. Caller owns `url`. */
export function downloadUrl(url: string, filename: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function downloadBlob(blob: Blob, filename: string): void {
  if (saveInApp(blob, filename)) return;
  const url = URL.createObjectURL(blob);
  try {
    downloadUrl(url, filename);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Drops characters browsers and filesystems reject. Moved from SessionDocuments.tsx. */
export function safeFileName(title: string): string {
  return title.trim().replace(/[/\\?%*:|"<>]/g, "-").slice(0, 80) || "document";
}
