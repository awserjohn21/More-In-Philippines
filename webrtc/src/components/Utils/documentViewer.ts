import api from "./apiClient";

/**
 * Resolves a stored file reference to a viewable URL. Since uploads can now land on
 * either S3 (an opaque key, needs a presigned GET) or a Blossom server (already a full
 * public URL), detect which one we're holding rather than assuming S3.
 */
export async function resolveDocumentUrl(fileKey: string): Promise<string | undefined> {
  if (/^https?:\/\//i.test(fileKey)) return fileKey;

  const { data } = await api.post<{ url?: string }>("/api/get_document", { key_file: fileKey });
  return data.url;
}
