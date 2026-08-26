import { RefObject, MutableRefObject } from "react";
import { MediaConnection } from "peerjs";

/** Represents the WebRTC and signaling state for a call. */
export interface CallState {
  peerRef: any;
  socketRef: MutableRefObject<WebSocket | null>;
  localStreamRef: MutableRefObject<MediaStream | null>;
  localVideoRef: RefObject<HTMLVideoElement | null>;
  videoRefs: RefObject<{ [id: string]: HTMLVideoElement | null } | null>;
  peers: any;
  remotePeerIds: string[];
  localPeerId: string;
  participants: Record<string, string>;
  /** Stable Nostr identity (npub) per peer, parallel to `participants` — populated
   * from the presence WS join payload, used to key pairwise room-chat MLS lines. */
  participantNpubs: Record<string, string | null>;

  setPeers: (
    peers: Record<string, MediaConnection> |
      ((prev: Record<string, MediaConnection>) => Record<string, MediaConnection>)
  ) => void;
  setRemotePeerIds: (updater: string[] | ((prev: string[]) => string[])) => void;
  setLocalPeerId: (id: string) => void;
  upsertParticipant: (peerId: string, displayName: string) => void;
  removeParticipant: (peerId: string) => void;
  clearParticipants: () => void;
  upsertParticipantNpub: (peerId: string, npub: string | null) => void;
  reset: () => void;
}
