import {create} from 'zustand';
import { LoginType, RegisterType, IdType, SignupType, ProfileType } from './AuthTypes';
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