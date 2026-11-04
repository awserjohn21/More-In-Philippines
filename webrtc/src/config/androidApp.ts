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

/**
 * Every copy the button may serve, each in a different Google account. On launch day Google
 * paused downloads of the APK for the account sharing it; copies in that same account were paused
 * with it, copies in teammates' Drives were not. So a new copy only adds capacity from a new
 * account, and each owner must replace theirs through "Manage versions" on every release, or the
 * button serves an old build.
 */
export const ANDROID_APP_FILE_IDS: readonly string[] = [
  ANDROID_APP_FILE_ID, // dev1
  "12ehmwKnp6AtzcYfX7WuCEvGwfJOA6WtW", // dev2
  "1jisQCcY-oVMQrzflHOEXXj_bKzGdn3FP", // dev3
  "1PVz3Z8l2J8DKs8E4Nw8yiFZWckYVnH4P", // dev4
  "1NuKSEXZifgFpqvUobYSovq_Gf6uZKHvb", // dev5
  "1ih6EU7yLkEmVy-KtTa8y0v_oFJfILP3A", // dev6
];

/**
 * Google's brand guidelines ask for these wherever "Android" is named. The footer carries the short
 * form on every public page; the About page carries the full sentences.
 */
export const ANDROID_TRADEMARK_NOTICE = "Android is a trademark of Google LLC.";
export const ANDROID_ROBOT_CC_NOTICE =
  "The Android robot is reproduced or modified from work created and shared by Google and used according to terms described in the Creative Commons 3.0 Attribution License.";
export const ANDROID_FOOTER_NOTICE = `${ANDROID_TRADEMARK_NOTICE} Android robot: CC BY 3.0, Google.`;
