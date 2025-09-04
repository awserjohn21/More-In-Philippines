import { create } from "zustand";
import { CallState } from "./GlobalStates";
import { createRef } from "react";

export const useCallTypes = create<CallState>((set) => ({
  peerRef: null,
  socketRef: { current: null },
  localStreamRef: { current: null },
  localVideoRef: createRef<HTMLVideoElement>(),   // 👈 ref object
  videoRefs: createRef<{ [id: string]: HTMLVideoElement | null }>(), // 👈 ref object
  peers: {},
  remotePeerIds: [],
  localPeerId: "",

  
  setPeers: (updater) =>
    set((state) => ({
      peers:
        typeof updater === "function"
          ? updater(state.peers)
          : updater,
    })),
  setRemotePeerIds: (updater) =>
    set((state) => ({
      remotePeerIds:
        typeof updater === "function"
          ? (updater as (prev: string[]) => string[])(state.remotePeerIds)
          : updater,
    })),
  setLocalPeerId: (id) => set({ localPeerId: id }),
  reset: () =>
    set({
      peers: {},
      remotePeerIds: [],
      localPeerId: "",
      peerRef: null,
      socketRef: createRef<WebSocket>(),
      localStreamRef: createRef<MediaStream>(),
      localVideoRef: createRef<HTMLVideoElement>(),  // reset
      videoRefs: createRef<{ [id: string]: HTMLVideoElement | null }>(), // reset
    }),
}));
