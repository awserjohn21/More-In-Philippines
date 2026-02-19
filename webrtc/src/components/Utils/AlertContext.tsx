import Swal from "sweetalert2";

export type AlertVariant = "success" | "danger" | "warning" | "info";

export function showAlert(message: string, variant: AlertVariant = "info") {
    const iconMap: Record<AlertVariant, "success" | "error" | "warning" | "info"> = {
        success: "success",
        danger: "error",
        warning: "warning",
        info: "info",
    };

    Swal.fire({
        icon: iconMap[variant],
        title: variant.charAt(0).toUpperCase() + variant.slice(1),
        text: message,
        confirmButtonColor: variant === 'danger' ? '#dc3545' : variant === 'success' ? '#198754' : '#0d6efd',
    });
}

export async function showConfirm(title: string, text: string, confirmButtonText: string = "Yes", cancelButtonText: string = "No") {
    const result = await Swal.fire({
        title,
        text,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#198754',
        cancelButtonColor: '#6c757d',
        confirmButtonText,
        cancelButtonText,
        reverseButtons: true
    });
    return result.isConfirmed;
}

// Keeping this for components that might still be using the Provider/Hook pattern
// but redirecting it to search for sweetalert2
export const AlertProvider = ({ children }: { children: React.ReactNode }) => <>{children}</>;
export const useAlert = () => ({ showAlert, showConfirm });

