import {create} from "zustand";
import { DocType } from "./QuillTypes";

/** Zustand store for Quill editor: selected doc id, setSelectedQuill, clearQuill, and clearYjsContent (set by RoomUtils). */
export const useQuillState = create<DocType>((set) => ({
    selectedQuill: "",
    setSelectedQuill: (doc) => set({ selectedQuill: doc }),
    clearQuill: () => set({ selectedQuill: "" }),
    clearYjsContent: () => {}, // placeholder
  }));
  