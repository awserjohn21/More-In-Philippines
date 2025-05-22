import {create} from 'zustand';
import { LoginType,RegisterType } from './AuthTypes';

export const useLoginState = create<LoginType>((set) => ({
    formData: {
        email:"",
        password:""
    },
    setFormData:(key, value) => set((state) => ({
        formData:{
            ...state.formData,
            [key]: value
        }
    })),
    clearFormData: () => set({formData: {email: "", password: ""}})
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