// components/UserName.tsx
import { useUserStore } from "../States/FeedStates"

import styles from "./Feed.module.css";
import { nip19 } from "nostr-tools";

/** Formats a Unix timestamp (ms) as relative time: "Just now", "Xm ago", "Xh ago", "Xd ago". */
const formatTimestamp = (timestamp: number): string => {


  const date = new Date(timestamp);
  const now = new Date();
  const diffInMs = now.getTime() - date.getTime();

  const diffInMinutes = Math.floor(diffInMs / (1000 * 60));
  const diffInHours = Math.floor(diffInMs / (1000 * 60 * 60));
  const diffInDays = Math.floor(diffInMs / (1000 * 60 * 60 * 24));

  if (diffInMinutes < 1) {
    return "Just now";
  } else if (diffInMinutes < 60) {
    return `${diffInMinutes}m ago`;
  } else if (diffInHours < 24) {
    return `${diffInHours}h ago`;
  } else {
    return `${diffInDays}d ago`;
  }
}

/** Renders feed author avatar, display name (from store or npub shorthand), and relative timestamp. */
export function UserName({ pubkey, created_at }: { pubkey: string, created_at: number }) {

  // Use original pubkey for lookup, but encode for display
  const user = useUserStore((s) => s.users[pubkey]);
  const encodedPubkey = nip19.npubEncode(pubkey);

  const displayName = user?.displayName?.trim() ? user.displayName : encodedPubkey.slice(0, 8) + "..." + encodedPubkey.slice(-4);
  const profileUrl = user?.profileUrl?.trim() ? user.profileUrl : `https://static.vecteezy.com/system/resources/thumbnails/001/840/618/small/picture-profile-icon-male-icon-human-or-people-sign-and-symbol-free-vector.jpg`;

  return (
    <div className={styles.profileRow}>
      <img
        src={profileUrl}
        alt={`${displayName}'s profile`}
        className={styles.avatar}
      />
      <div className={styles.userInfo}>
        <h3 className={styles.username}>{displayName}</h3>
        <p className={styles.timestamp}>
          {formatTimestamp(created_at * 1000)}
        </p>
      </div>
    </div>
  );
}