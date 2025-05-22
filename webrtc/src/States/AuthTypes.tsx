export type LoginType = {
    formData: {
        email: string
        password: string
    }
    setFormData: (key: string, value: string) => void
    clearFormData: () => void
}

export type RegisterType = {
    formData:{
        name: string
        email: string
        password: string
    }
    setFormData: (key: string, value: string) => void
    clearFormData: () => void
}