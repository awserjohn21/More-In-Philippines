export type LoginType = {
    formData: {
        email: string
        password: string
        nsec: string
    }
    setFormData: (key: string, value: string) => void
    clearFormData: () => void
}

export type RegisterType = {
    formData:{
        name: string
    }
    setFormData: (key: string, value: string) => void
    clearFormData: () => void
}

export type ProfileType = {
    formData: {
        profilePic: File | null
    }
    setFormData: (key: string, value: File | null) => void
    clearFormData: () => void
}

export type IdType = {
    formData:{
        id: string
    }
    setFormData: (key: string, value: string) => void
    clearFormData: () => void
}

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

export type TokenType = {
    accessToken: string | null;
    setAccessToken: (token: string | null) => void;
    clearAccessToken: () => void;
}