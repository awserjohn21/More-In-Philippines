import { SignupCredsProps, SignupIDProps, SignupFaceProps } from "../Props/SignupProps";

export const isStep1Valid = (formData: SignupCredsProps) => {
    return (
        formData.name.trim() !== ""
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

export function getCookie(name: string): string | null {
  const cookies = document.cookie ? document.cookie.split('; ') : [];
  for (const c of cookies) {
    const [k, ...v] = c.split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}
