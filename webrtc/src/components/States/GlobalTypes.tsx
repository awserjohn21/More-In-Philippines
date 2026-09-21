import { create } from "zustand";
import { CallState } from "./GlobalStates";
import { createRef } from "react";
import { initialAudioDspStatus } from "../Utils/AudioDspTypes";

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
  participants: {},
  participantNpubs: {},
  audioDspStatus: initialAudioDspStatus,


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
  /** Upsert participant display name by peer id. */
  upsertParticipant: (peerId, displayName) =>
    set((state) => ({
      participants: {
        ...state.participants,
        [peerId]: displayName || "Participant",
      },
    })),
  /** Remove participant by peer id. */
  removeParticipant: (peerId) =>
    set((state) => {
      const nextParticipants = { ...state.participants };
      delete nextParticipants[peerId];
      const nextNpubs = { ...state.participantNpubs };
      delete nextNpubs[peerId];
      return { participants: nextParticipants, participantNpubs: nextNpubs };
    }),
  /** Clear all participants in roster. */
  clearParticipants: () => set({ participants: {}, participantNpubs: {} }),
  /** Upsert a participant's stable Nostr identity by peer id. */
  upsertParticipantNpub: (peerId, npub) =>
    set((state) => ({
      participantNpubs: {
        ...state.participantNpubs,
        [peerId]: npub,
      },
    })),
  /** Merge a partial DSP status update; stamps `updatedAt` so subscribers can tell
   * a genuine re-report from an unchanged one. */
  setAudioDspStatus: (next) =>
    set((state) => ({
      audioDspStatus: { ...state.audioDspStatus, ...next, updatedAt: Date.now() },
    })),
  /** Reset all call state and refs. */
  reset: () =>
    set({
      peers: {},
      remotePeerIds: [],
      localPeerId: "",
      participants: {},
      participantNpubs: {},
      // Cleared so a rejoin can't inherit a stale badge from the previous call.
      audioDspStatus: initialAudioDspStatus,
      peerRef: { current: null },
      socketRef: { current: null },
      localStreamRef: { current: null },
      localVideoRef: createRef<HTMLVideoElement>(),  // reset
      videoRefs: createRef<{ [id: string]: HTMLVideoElement | null }>(), // reset
    }),
}));
