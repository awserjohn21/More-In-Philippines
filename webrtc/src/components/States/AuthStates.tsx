import { create } from 'zustand';
import { LoginType, RegisterType, IdType, SignupType, ProfileType, TokenType, AffidavitType, PendingKeyType } from './AuthTypes';
import { getActiveAuthContext, setActiveAuthContext } from '../Utils/AuthContext';


/** Zustand store for login form (email, password, nsec) and setters/clear. */
export const useLoginState = create<LoginType>((set) => ({
    formData: {
        email: "",
        password: "",
        nsec: ""
    },
    setFormData: (key, value) => set((state) => ({
        formData: {
            ...state.formData,
            [key]: value
        }
    })),
    clearFormData: () => set({ formData: { email: "", password: "", nsec: "" } })
}))

/** Zustand store for registration form (name, profile file) and setters/clear. */
export const useRegisterState = create<RegisterType>((set) => ({
    formData: {
        name: "",
        profile: File
    },
    setFormData: (key, value) => set((state) => ({
        formData: {
            ...state.formData,
            [key]: value
        }
    })),
    clearFormData: () => set({ formData: { name: "" } })
}))

/** Zustand store for profile form (profilePic) and setters/clear. */
export const useProfileState = create<ProfileType>((set) => ({
    formData: {
        profilePic: null
    },
    setFormData: (key, value) => set((state) => ({
        formData: {
            ...state.formData,
            [key]: value
        }
    })),
    clearFormData: () => set({ formData: { profilePic: null } })
}))

/** Zustand store for ID form (id, liveCheckPhoto) and setters/clear. */
export const useIdState = create<IdType>((set) => ({
    formData: {
        id: "",
        liveCheckPhoto: ""
    },
    setFormData: (key, value) => set((state) => ({
        formData: {
            ...state.formData,
            [key]: value
        }
    })),
    clearFormData: () => set({ formData: { id: "", liveCheckPhoto: "" } })
}))

/** Zustand store for signup form (name, email, password, id, face) and setters/clear. */
export const useSignupState = create<SignupType>((set) => ({
    formData: {
        name: "",
        email: "",
        password: "",
        id: "",
        face: ""
    },
    setFormData: (key, value) => set((state) => ({
        formData: {
            ...state.formData,
            [key]: value
        }
    })),
    clearFormData: () => set({ formData: { name: "", email: "", password: "", id: "", face: "" } })
}))

const closedAffidavitFlow = { open: false, step: "id" as const, mode: "submit" as const };

const emptyAffidavitFormData = {
    npub: "",
    submissionId: null,
    fullName: "",
    country: "",
    address: "",
    idCardImage: "",
    lawyerRegistryWebsite: "",
    verifiedRegistryUrl: "",
    generatedPdfBlob: null,
    uploadedAffidavit: "",
    affidavitKey: "",
    idCardKey: "",
};

/** Zustand store for affidavit generation form (Step 2). */
export const useAffidavitState = create<AffidavitType>((set) => ({
    formData: { ...emptyAffidavitFormData },
    flow: { ...closedAffidavitFlow },
    setFormData: (key, value) => set((state) => ({
        formData: {
            ...state.formData,
            [key]: value
        }
    })),
    setFlow: (flow) => set((state) => ({ flow: { ...state.flow, ...flow } })),
    // Also closes the flow, so "clear" genuinely means clear. Safe for the one caller
    // that starts a flow (AffidavitStatus.startFlow), which sets the position *after*
    // clearing; accountCreation's clear wants it closed anyway.
    clearFormData: () => set({ formData: { ...emptyAffidavitFormData }, flow: { ...closedAffidavitFlow } })
}))

/** In-memory only — see `PendingKeyType` for why this exists and why it isn't persisted. */
export const usePendingKeyState = create<PendingKeyType>((set) => ({
    npub: null,
    nsec: null,
    signerType: null,
    setPendingKey: ({ npub, nsec, signerType }) => set({ npub, nsec: nsec ?? null, signerType }),
    clearPendingKey: () => set({ npub: null, nsec: null, signerType: null }),
}))

/** In-memory auth store: access token only (not persisted). Used for Bearer auth and refresh. */
export const useTokenState = create<TokenType>((set) => ({
    accessToken: null,
    npub: null,
    authContext: getActiveAuthContext(),
    setAccessToken: (token) => set({ accessToken: token }),
    setNpub: (npub) => set({ npub }),
    setAuthContext: (context) => {
        setActiveAuthContext(context);
        set({ authContext: context });
    },
    clearAccessToken: () => set({ accessToken: null, npub: null })
}))