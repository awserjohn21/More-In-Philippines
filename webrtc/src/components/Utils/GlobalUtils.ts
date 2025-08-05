import { SignupFormProps } from "../Props/SignupProps";

export const isStep1Valid = (formData: SignupFormProps) => {
    return (
        formData.name.trim() !== "" &&
        formData.email.trim() !== "" &&
        [redacted].trim() !== ""
    );
}
export const isStep2Valid = (formData: SignupFormProps) => {
    return (
        formData.id !== null && 
        formData.id?.trim() !== ""
    );
}

export const isStep3Valid = (formData: SignupFormProps) => {
    return (
        formData.face !== null &&
        formData.face?.trim() !== ""
    );
}

export const isAllStepsValid = (formData: SignupFormProps) => {
    return (
        isStep1Valid(formData) &&
        isStep2Valid(formData) &&
        isStep3Valid(formData)
    );
}