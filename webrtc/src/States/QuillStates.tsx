import {create} from "zustand";
import { DocType } from "./QuillTypes";

// In your Zustand store (QuillStates.ts)
export const useQuillState = create<DocType>((set) => ({
    selectedQuill: "",
    setSelectedQuill: (doc) => set({ selectedQuill: doc }),
    clearQuill: () => set({ selectedQuill: "" }),
    clearYjsContent: () => {}, // placeholder
  }));
  