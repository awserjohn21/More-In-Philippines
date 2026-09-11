import { RefObject, MutableRefObject } from "react";
import Peer, { MediaConnection } from "peerjs";
import { AudioDspStatus } from "../Utils/AudioDspTypes";

/**
 * A peer's open media connections, keyed by remote peer id — the runtime shape of
 * `Peer.connections`, which peerjs itself types only as `Object` (and marks deprecated), so it
 * cannot be indexed or iterated usefully without this. The values are arrays because peerjs
 * allows more than one connection per remote peer.
 *
 * `MediaConnection`, not `DataConnection`: this app never opens a data channel — every
 * connection comes from `peer.call()` or the `peer.on("call")` handler.
 */
export type PeerConnections = Record<string, MediaConnection[]>;

/** Represents the WebRTC and signaling state for a call. */
export interface CallState {
  // `MutableRefObject` matches the sibling refs below. React marks it deprecated in favour of a
  // now-mutable `RefObject`, but migrating one field alone would just make this interface
  // inconsistent with itself.
  peerRef: MutableRefObject<Peer | null>;
  socketRef: MutableRefObject<WebSocket | null>;
  localStreamRef: MutableRefObject<MediaStream | null>;
  localVideoRef: RefObject<HTMLVideoElement | null>;
  videoRefs: RefObject<{ [id: string]: HTMLVideoElement | null } | null>;
  /** Exactly what `setPeers` below already declares it accepts. */
  peers: Record<string, MediaConnection>;
  remotePeerIds: string[];
  localPeerId: string;
  participants: Record<string, string>;
  /** Stable Nostr identity (npub) per peer, parallel to `participants` — populated
   * from the presence WS join payload, used to key pairwise room-chat MLS lines. */
  participantNpubs: Record<string, string | null>;
  /** Live state of the outgoing audio DSP chain — what is *actually* running, not
   * what the user's toggles requested. Written by VideoConference during acquisition
   * and on every mid-call change; read by the mic-bar indicator and DeviceSettingsDialog. */
  audioDspStatus: AudioDspStatus;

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
  /** Merge a partial DSP status update; stamps `updatedAt`. */
  setAudioDspStatus: (next: Partial<Omit<AudioDspStatus, "updatedAt">>) => void;
  reset: () => void;
}
