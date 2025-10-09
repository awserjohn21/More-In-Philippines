export interface SignupProps {
    onNext: () => void;
    onPrev?: () => void;
}

export interface SignupCredsProps {
    name: string;
    id?: string;
    face?: string | null;
}

export interface SignupIDProps {
    id: string
}

export interface SignupFaceProps {
    isExisting: boolean;
    onNext?: () => void;
    onPrev?: () => void;
}