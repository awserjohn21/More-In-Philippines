import { useEffect, useState } from 'react';
import { convertToHex, fetchMetadata } from '../Utils/NostrUtilsGlobal';
import { displayNameFromMetadata } from '../Utils/npubDisplay';

/**
 * Resolves a lawyer's display name from their npub via Nostr kind-0 metadata — the same
 * lookup `AppTopBar`/`LawyerTopBar` use for their own display names.
 *
 * Notifications store the lawyer's `npub`, not a name snapshot, precisely so the name can
 * be resolved fresh here and can never go stale. Returns `null` until (or unless) it
 * resolves — every caller is expected to have generic fallback copy that names no one,
 * since this legitimately stays null for an unreachable relay or an npub with no profile.
 */
export function useLawyerDisplayName(npub?: string): string | null {
  const [lawyerName, setLawyerName] = useState<string | null>(null);

  useEffect(() => {
    setLawyerName(null);
    if (!npub) return;
    const hex = convertToHex(npub);
    if (!hex) return;
    let mounted = true;
    fetchMetadata(hex)
      .then((meta) => {
        if (!mounted) return;
        const name = displayNameFromMetadata(meta);
        if (name) setLawyerName(name);
      })
      .catch(() => {});
    return () => { mounted = false; };
  }, [npub]);

  return lawyerName;
}
