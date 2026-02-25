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

  setPeers: (
    peers: Record<string, MediaConnection> |
      ((prev: Record<string, MediaConnection>) => Record<string, MediaConnection>)
  ) => void;
  setRemotePeerIds: (updater: string[] | ((prev: string[]) => string[])) => void;
  setLocalPeerId: (id: string) => void;
  reset: () => void;
}
