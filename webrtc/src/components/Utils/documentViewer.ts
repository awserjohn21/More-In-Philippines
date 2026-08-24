import api from "./apiClient";

/**
 * Resolves a stored file reference to a viewable, non-shareable blob: URL.
 * Presigned S3/GCS URLs carry their own auth in the query string, so handing
 * that URL directly to <img src>/window.open puts a bearer credential into
 * browser history, Referer headers, and screenshots. Fetching the bytes
 * ourselves and wrapping them in a blob: URL keeps the credential-bearing
 * URL out of the browser chrome entirely — it's scoped to this tab/session
 * and dies when revoked or the page unloads.
 */
export async function resolveDocumentUrl(fileKey: string): Promise<string | undefined> {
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
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}
