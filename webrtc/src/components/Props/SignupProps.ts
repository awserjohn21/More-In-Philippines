export interface SignupProps {
    onNext: () => void;
    onPrev?: () => void;
}

export interface SignupCredsProps {
    name: string;
    email: string;
    password: string;
    id?: string;
    face?: string | null;
}

export interface SignupIDProps {
    id: string
}

export interface SignupFaceProps {
    face: string
}