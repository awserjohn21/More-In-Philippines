import { getNamespacedAccountInfo } from "./AuthContext";
import { uploadBlossomExt } from "./NostrUtilsExt";
import { uploadBlossom } from "./NostrUtilsMan";

/**
 * Uploads a file to the user's preferred Blossom server (BUD-02), signing the
 * auth event with whichever signer (NIP-07 extension or local nsec) the user
 * is currently logged in with. Single entry point for every upload call site
 * now that AWS S3 has been removed.
 */
export async function uploadMedia(file: File): Promise<string> {
  const accountInfo = getNamespacedAccountInfo();
  const signerType = accountInfo.signerType;

  let url: string | undefined;
  if (signerType === "nip-07") {
    url = await uploadBlossomExt(file);
  } else if (signerType === "nsec") {
    url = await uploadBlossom(file, accountInfo.nsec as string);
  } else {
    throw new Error("No signer available to authorize the upload.");
  }

  if (!url) throw new Error("Blossom upload failed.");
  return url;
}
