/**
 * The MoreInLaw Android app, shared from the company Google Drive. Each release replaces the file
 * through Drive's "Manage versions", which keeps this ID, so it only changes if the file is
 * deleted and uploaded again.
 */
export const ANDROID_APP_FILE_ID = "1-hJ93W9cxLfCUUtr_pvjKzGPkeUHUakT";

/**
 * A browser key from the company's Google Cloud project, restricted to the Drive API. It is not a
 * secret: it only reads files already shared with anyone who has the link. Created 2026-10-28 in
 * Cloud Shell as "MoreInLaw Android download".
 */
export const ANDROID_DRIVE_API_KEY = "AIzaSyDtIWwVKDSjEh_SdehkOsA6GiwS2vbvRp0";

/**
 * Where the download button points. Drive's own download address (with `confirm=t` and no
 * Referer) starts the download at once only for a browser not signed in to Google; a signed-in one
 * gets Drive's "Download anyway" page. The Drive API serves the file to everyone, so it is used as
 * soon as there is a key. Chrome's own prompt for an APK appears either way.
 */
export function androidAppUrl(fileId: string, apiKey: string): string {
  const key = apiKey.trim();
  return key
    ? `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&key=${key}`
    : `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`;
}

export const ANDROID_APP_URL = androidAppUrl(ANDROID_APP_FILE_ID, ANDROID_DRIVE_API_KEY);
