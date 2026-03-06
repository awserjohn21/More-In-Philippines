import Swal from "sweetalert2";

/**
 * Possible visual variants for an alert modal.
 */
export type AlertVariant = "success" | "danger" | "warning" | "info";

/** Represents the current state of an active alert. */
export interface AlertState {
    message: string;
    variant: AlertVariant;
}

/** Shows a SweetAlert2 modal with the given message and variant. */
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

/** Shows a SweetAlert2 confirm dialog. */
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

/** Retrieves the value of a specific cookie by name. */
export const AlertProvider = ({ children }: { children: React.ReactNode }) => <>{children}</>;
/** Returns showAlert and showConfirm for use in components. */
export const useAlert = () => ({ showAlert, showConfirm });
