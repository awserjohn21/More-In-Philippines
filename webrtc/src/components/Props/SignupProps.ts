export interface SignupProps {
    onNext: () => void;
    onPrev?: () => void;
}

export interface SignupCredsProps {
    name: string;
    id?: string;
    face?: string | null;
}

export interface SignupIDProps {
    id: string
}

export interface SignupFaceProps {
    isExisting: boolean;
    onNext?: () => void;
    onPrev?: () => void;
    /** Authenticated npub to use for this flow. When provided, takes priority over
     * reading from localStorage's accountInfo — lets an already-authenticated caller
     * (e.g. a profile-tab flow) supply identity directly instead of relying on the
     * wizard's local-storage-based account info. */
    npub?: string;
    /** When provided, called instead of the isExisting-branch promotion/badge logic
     * and the default "submitted" screen once face verification succeeds and the
     * lawyer continues. Lets a non-wizard caller (e.g. a profile-tab affidavit flow)
     * own what "done" means here, without touching behavior for existing callers
     * that don't pass this. */
    onComplete?: () => void;
}