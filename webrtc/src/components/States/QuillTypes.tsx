/**
 * Represents the state and actions for the collaborative Quill editor.
 */
export type DocType = {
    /** The current selected document ID or room name. */
    selectedQuill: string;
    /** Sets the active document ID. */
    setSelectedQuill: (docs: string) => void;
    /** Clears the selected document ID. */
    clearQuill: () => void;
    /** Resets the Yjs collaborative content (typically assigned by RoomUtils). */
    clearLocalDocState: () => void;
};
