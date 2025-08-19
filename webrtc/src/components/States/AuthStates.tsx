import {create} from 'zustand';
import { LoginType, RegisterType, IdType, SignupType } from './AuthTypes';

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
        email:"",
        password:"",
    },
    setFormData:(key, value) => set((state) => ({
        formData:{
            ...state.formData,
            [key]: value
        }
    })),
    clearFormData: () => set({formData: {name: "", email: "", password: ""}})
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