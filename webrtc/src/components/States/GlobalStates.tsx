import { RefObject, MutableRefObject } from "react";
import { MediaConnection } from "peerjs";
import { AudioDspStatus } from "../Utils/AudioDspTypes";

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
