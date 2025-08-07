export interface SignupProps {
    onNext: () => void;
    onPrev?: () => void;
}

export interface SignupFormProps {
    name: string;
    email: string;
    password: string;
    id?: string | null;
    face?: string | null;
}