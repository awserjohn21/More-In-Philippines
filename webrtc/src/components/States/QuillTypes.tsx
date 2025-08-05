export type DocType = {
    selectedQuill: string;   
    setSelectedQuill: (docs: string) => void;
    clearQuill: () => void;
    clearYjsContent: () => void; // New action
};
