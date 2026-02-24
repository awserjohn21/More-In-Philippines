import { create } from "zustand";
import { CallState } from "./GlobalStates";
import { createRef } from "react";

/** Zustand store for managing WebRTC call lifecycle, media refs, and peer connections. */
export const useCallTypes = create<CallState>((set) => ({
  peerRef: { current: null },
  socketRef: { current: null },
  localStreamRef: { current: null },
  localVideoRef: createRef<HTMLVideoElement>(),   // 👈 ref object
  videoRefs: createRef<{ [id: string]: HTMLVideoElement | null }>(), // 👈 ref object
  peers: {},
  remotePeerIds: [],
  localPeerId: "",


  /** Set or update the peers map. */
  setPeers: (updater) =>
    set((state) => ({
      peers:
        typeof updater === "function"
          ? updater(state.peers)
          : updater,
    })),
  /** Set or update the list of remote peer IDs. */
  setRemotePeerIds: (updater) =>
    set((state) => ({
      remotePeerIds:
        typeof updater === "function"
          ? (updater as (prev: string[]) => string[])(state.remotePeerIds)
          : updater,
    })),
  /** Set the local PeerJS id. */
  setLocalPeerId: (id) => set({ localPeerId: id }),
  /** Reset all call state and refs. */
  reset: () =>
    set({
      peers: {},
      remotePeerIds: [],
      localPeerId: "",
      peerRef: { current: null },
      socketRef: { current: null },
      localStreamRef: { current: null },
      localVideoRef: createRef<HTMLVideoElement>(),  // reset
      videoRefs: createRef<{ [id: string]: HTMLVideoElement | null }>(), // reset
    }),
}));
