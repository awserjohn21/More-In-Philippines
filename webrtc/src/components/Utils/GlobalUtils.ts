import { SignupCredsProps, SignupIDProps, SignupFaceProps } from "../Props/SignupProps";

export const isStep1Valid = (formData: SignupCredsProps) => {
    return (
        formData.name.trim() !== "" &&
        formData.email.trim() !== "" &&
        [redacted].trim() !== ""
    );
}
export const isStep2Valid = (formData: SignupIDProps) => {
    return (
        formData.id !== null && 
        formData.id?.trim() !== ""
    );
}

export const isStep3Valid = (formData: SignupFaceProps) => {
    return (
        formData.face !== null &&
        formData.face?.trim() !== ""
    );
}

export const isAllStepsValid = (formDataCreds: SignupCredsProps, formDataID: SignupIDProps, formDataFace: SignupFaceProps) => {
    return (
        isStep1Valid(formDataCreds) &&
        isStep2Valid(formDataID) &&
        isStep3Valid(formDataFace)
    );
}