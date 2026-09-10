import { create } from "zustand";

/**
 * Who is currently speaking, in its own store — deliberately outside the room roster.
 *
 * ## Why this is separate
 *
 * Speaking state transitions several times a second in a real conversation, and it used to
 * travel through `VideoConference`'s `onRosterChange` callback into `SessionPage`'s `useState`.
 * From there it re-rendered `SessionPage` and therefore `<QuillEditor />`, `RoomPanel`, and the
 * whole of `VideoConference`'s ~800-line JSX (which is not memoized and receives fresh
 * inline-arrow props on every render). A Quill+Yjs re-render several times a second, on the same
 * main thread already running four video encoders, is a direct contributor to the choppiness the
 * room was reported to have at 4-5 participants — and it gets worse as participants are added,
 * because more people means more speech transitions.
 *
 * This is structurally the same defect that was fixed for the once-per-second call timer by
 * extracting `CallTimer`; it was simply re-triggered by speech instead of by a clock.
 *
 * ## How to consume it
 *
 * Never read the whole `ids` set in a component that renders more than the indicator itself.
 * Subscribe through the hooks below, which return a primitive, so a subscriber re-renders only
 * when the value it actually displays changes:
 *
 *   - `useIsSpeaking(peerId)` → boolean, for one participant's own indicator.
 *   - `useFirstSpeaking(candidates)` → string | null, for speaker-layout focus, which should
 *     only re-render when focus genuinely moves.
 *
 * The store outlives the component tree, so whoever populates it must clear it on teardown.
 */

/** Sentinel for the local participant, who has no remote peer id of their own. */
export const LOCAL_SPEAKER_ID = "__local__";

interface SpeakingState {
  ids: Set<string>;
  setSpeaking: (next: Set<string>) => void;
  clear: () => void;
}

export const useSpeakingState = create<SpeakingState>((set) => ({
  ids: new Set<string>(),
  setSpeaking: (next) => set({ ids: next }),
  clear: () => set({ ids: new Set<string>() }),
}));

/** Boolean selector: re-renders the subscriber only when THIS peer's speaking state flips. */
export const useIsSpeaking = (peerId: string): boolean =>
  useSpeakingState((s) => s.ids.has(peerId));

/**
 * The first speaking peer among `candidates`, for speaker-layout focus.
 *
 * Returns a string, so a subscriber re-renders only when the focused peer changes — a genuine
 * layout change — rather than on every speech transition anywhere in the room.
 */
export const useFirstSpeaking = (candidates: string[]): string | null =>
  useSpeakingState((s) => candidates.find((id) => s.ids.has(id)) ?? null);
