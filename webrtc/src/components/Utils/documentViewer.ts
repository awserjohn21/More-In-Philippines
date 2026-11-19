import api from "./apiClient";
import { downloadBlob } from "./downloadFile";

/**
 * Resolves a stored file reference to a viewable, non-shareable blob: URL.
 * Presigned S3/GCS URLs carry their own auth in the query string, so handing
 * that URL directly to <img src>/window.open puts a bearer credential into
 * browser history, Referer headers, and screenshots. Fetching the bytes
 * ourselves and wrapping them in a blob: URL keeps the credential-bearing
 * URL out of the browser chrome entirely — it's scoped to this tab/session
 * and dies when revoked or the page unloads.
 */
export async function fetchDocumentBlob(fileKey: string): Promise<Blob | undefined> {
  let url: string | undefined;

  if (/^https?:\/\//i.test(fileKey)) {
    url = fileKey; // Blossom: already a public URL, no presign step needed
  } else {
    const { data } = await api.post<{ url?: string }>("/api/get_document", { key_file: fileKey });
    url = data.url;
  }
  if (!url) return undefined;

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch document (${res.status})`);
  return res.blob();
}

export async function resolveDocumentUrl(fileKey: string): Promise<string | undefined> {
  const blob = await fetchDocumentBlob(fileKey);
  return blob ? URL.createObjectURL(blob) : undefined;
}

const EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export function fileNameFor(blob: Blob, baseName: string): string {
  const ext = EXTENSIONS[blob.type];
  return ext ? `${baseName}.${ext}` : baseName;
}

/** Saves a stored file to disk. Returns false when the key resolves to nothing. */
export async function downloadStoredDocument(fileKey: string, baseName: string): Promise<boolean> {
  const blob = await fetchDocumentBlob(fileKey);
  if (!blob) return false;
  downloadBlob(blob, fileNameFor(blob, baseName));
  return true;
}
