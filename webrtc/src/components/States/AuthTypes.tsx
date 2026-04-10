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

/** Authentication token state. */
export type TokenType = {
    accessToken: string | null;
    authContext: "client" | "lawyer" | null;
    setAccessToken: (token: string | null) => void;
    setAuthContext: (context: "client" | "lawyer" | null) => void;
    clearAccessToken: () => void;
}