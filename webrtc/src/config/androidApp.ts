/**
 * The MoreInLaw Android app, shared from the company Google Drive. Each release replaces the file
 * through Drive's "Manage versions", which keeps this ID, so it only changes if the file is
 * deleted and uploaded again.
 */
export const ANDROID_APP_FILE_ID = "1-hJ93W9cxLfCUUtr_pvjKzGPkeUHUakT";

/**
 * Starts the download at once instead of opening Drive's file page. `confirm=t` skips Google's
 * "too large to scan for viruses" page, which every file this size gets; Chrome's own prompt for
 * an APK still appears, and no site can turn that off.
 */
export const ANDROID_APP_URL = `https://drive.usercontent.google.com/download?id=${ANDROID_APP_FILE_ID}&export=download&confirm=t`;
