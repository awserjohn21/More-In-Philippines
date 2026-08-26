import { AuthContextRole } from '../Utils/AuthContext';

/** State and actions for the login form. */
export type LoginType = {
    formData: {
        email: string
        password: string
        nsec: string
    }
    setFormData: (key: string, value: string) => void
    clearFormData: () => void
}

/** State and actions for the registration form. */
export type RegisterType = {
    formData: {
        name: string
        // Real Nostr kind-0 metadata field (see NostrUtilsMan.ts's publishMetadata),
        // not persisted to Postgres — same as `name`.
        country: string
    }
    setFormData: (key: string, value: string) => void
    clearFormData: () => void
}

/** State and actions for profile picture management. */
export type ProfileType = {
    formData: {
        profilePic: File | null
    }
    setFormData: (key: string, value: File | null) => void
    clearFormData: () => void
}

/** State for ID-related form data. */
export type IdType = {
    formData: {
        id: string
        liveCheckPhoto: string
    }
    setFormData: (key: string, value: string) => void
    clearFormData: () => void
}

/** State and actions for the signup form. */
export type SignupType = {
    formData: {
        name: string
        email: string
        password: string
        id: string
        face: string
    }
    setFormData: (key: string, value: string) => void
    clearFormData: () => void
}

/** Steps of the lawyer verification flow, in the order they run. */
export type AffidavitFlowStep = "id" | "generate" | "face" | "screening";
export type AffidavitFlowMode = "generate" | "submit";

/** State for affidavit form data (Step 2: generation + upload). */
export type AffidavitType = {
    formData: {
        npub: string              // populated from login before entering wizard
        submissionId: number | null
        fullName: string
        country: string
        address: string
        idCardImage: string          // base64 data URL of the lawyer ID card
        lawyerRegistryWebsite: string
        // Set only when IBP (or an equivalent registry) verification actually succeeded in
        // idVerification.tsx — distinct from lawyerRegistryWebsite, which is self-reported.
        verifiedRegistryUrl: string
        generatedPdfBlob: Blob | null // client-generated PDF before offline processing
        uploadedAffidavit: string     // base64 data URL of the signed/notarized scan
        // Stored keys of the uploaded scan and ID card. The submission itself is not
        // created until face verification passes, so these are held here in the meantime
        // rather than being written straight to a row — see faceVerification.tsx.
        affidavitKey: string
        idCardKey: string
    }
    /** Where the lawyer is in the verification flow.
     *
     * Deliberately outside formData, for two reasons: clearFormData() runs when a flow
     * starts and must not wipe the position it just set, and Profile.tsx renders tab
     * panels with a bare `&&` (no keepMounted), so component-local state would drop the
     * lawyer out of a half-finished flow every time they visited another tab. */
    flow: {
        open: boolean
        step: AffidavitFlowStep
        mode: AffidavitFlowMode
    }
    setFormData: (key: string, value: string | Blob | number | null) => void
    setFlow: (flow: Partial<AffidavitType["flow"]>) => void
    clearFormData: () => void
}

/**
 * A key that failed login with `USER_NOT_FOUND`, carried from the unified login page into
 * signup so the user doesn't lose the key they just typed by being handed a freshly generated
 * one instead. Transient by design — not persisted to storage, cleared once a signup flow
 * consumes it or the user navigates away.
 */
export type PendingKeyType = {
    npub: string | null
    nsec: string | null
    signerType: "nsec" | "nip-07" | null
    setPendingKey: (key: { npub: string; nsec?: string; signerType: "nsec" | "nip-07" }) => void
    clearPendingKey: () => void
}

/** Authentication token state. */
export type TokenType = {
    accessToken: string | null;
    npub: string | null;
    authContext: AuthContextRole | null;
    setAccessToken: (token: string | null) => void;
    setNpub: (npub: string | null) => void;
    setAuthContext: (context: AuthContextRole | null) => void;
    clearAccessToken: () => void;
}