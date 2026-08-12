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
    }
    setFormData: (key: string, value: string | Blob | number | null) => void
    clearFormData: () => void
}

/** Authentication token state. */
export type TokenType = {
    accessToken: string | null;
    npub: string | null;
    authContext: "client" | "lawyer" | "super_admin" | null;
    setAccessToken: (token: string | null) => void;
    setNpub: (npub: string | null) => void;
    setAuthContext: (context: "client" | "lawyer" | "super_admin" | null) => void;
    clearAccessToken: () => void;
}