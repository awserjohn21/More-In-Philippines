import {create} from 'zustand';
import { LoginType, RegisterType, IdType, SignupType, ProfileType, TokenType } from './AuthTypes';
import { profile } from 'console';

export const useLoginState = create<LoginType>((set) => ({
    formData: {
        email:"",
        password:"",
        nsec:""
    },
    setFormData:(key, value) => set((state) => ({
        formData:{
            ...state.formData,
            [key]: value
        }
    })),
    clearFormData: () => set({formData: {email: "", password: "", nsec: ""}})
}))

export const useRegisterState = create<RegisterType>((set) => ({
    formData: {
        name:"",  
        profile: File
    },
    setFormData:(key, value) => set((state) => ({
        formData:{
            ...state.formData,
            [key]: value
        }
    })),
    clearFormData: () => set({formData: {name: ""}})
}))

export const useProfileState = create<ProfileType>((set) => ({
    formData: {
        profilePic: null
    },
    setFormData:(key, value) => set((state) => ({
        formData:{
            ...state.formData,
            [key]: value
        }
    })),
    clearFormData: () => set({formData: {profilePic: null}})
}))

export const useIdState = create<IdType>((set) => ({
    formData: {
        id:""
    },
    setFormData:(key, value) => set((state) => ({
        formData:{
            ...state.formData,
            [key]: value
        }
    })),
    clearFormData: () => set({formData: {id: ""}})
}))

export const useSignupState = create<SignupType>((set) => ({
    formData: {
        name: "",
        email: "",
        password: "",
        id: "",
        face: ""
    },
    setFormData:(key, value) => set((state) => ({
        formData:{
            ...state.formData,
            [key]: value
        }
    })),
    clearFormData: () => set({formData: {name: "", email: "", password: "", id: "", face: ""}})
}))

// In-memory auth store: keeps access token in memory only (not persisted). This is useful
// for single-page usage where you don't want tokens in cookies/localStorage.
export const useTokenState = create<TokenType>((set) => ({
    accessToken: null,
    setAccessToken: (token) => set({ accessToken: token }),
    clearAccessToken: () => set({ accessToken: null })
}))