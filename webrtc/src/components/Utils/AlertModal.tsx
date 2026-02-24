import React from "react";
import { Button } from "react-bootstrap";
import { FaCheckCircle, FaExclamationCircle, FaInfoCircle } from "react-icons/fa";

/**
 * Supported visual themes for the alert modal.
 */
export type AlertVariant = "success" | "danger" | "warning" | "info";

/**
 * Represents the current state of an active alert.
 */
export interface AlertState {
    /** The alert message body. */
    message: string;
    /** The visual variant to use. */
    variant: AlertVariant;
}

const COLORS: Record<AlertVariant, string> = {
    success: "#198754",
    danger: "#dc3545",
    warning: "#e6a817",
    info: "#0dcaf0",
};

const ICONS: Record<AlertVariant, React.ReactElement> = {
    success: <FaCheckCircle size={52} />,
    danger: <FaExclamationCircle size={52} />,
    warning: <FaExclamationCircle size={52} />,
    info: <FaInfoCircle size={52} />,
};

const TITLES: Record<AlertVariant, string> = {
    success: "Success",
    danger: "Error",
    warning: "Warning",
    info: "Notice",
};

interface Props {
    alert: AlertState | null;
    onClose: () => void;
}

/** Full-screen modal that displays an alert message with icon and title by variant; click outside or button to close. */
export default function AlertModal({ alert, onClose }: Props) {
    if (!alert) return null;

    const color = COLORS[alert.variant];

    return (
        <div
            onClick={onClose}
            style={{
                position: "fixed",
                inset: 0,
                zIndex: 9999,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: "rgba(0,0,0,0.5)",
                backdropFilter: "blur(4px)",
            }}
        >
            <div
                onClick={(e) => e.stopPropagation()}
                style={{
                    background: "#fff",
                    borderRadius: "1.25rem",
                    padding: "3rem 3.5rem",
                    maxWidth: "440px",
                    width: "90%",
                    textAlign: "center",
                    boxShadow: "0 12px 48px rgba(0,0,0,0.28)",
                    borderTop: `6px solid ${color}`,
                }}
            >
                <div style={{ color, marginBottom: "1.25rem" }}>
                    {ICONS[alert.variant]}
                </div>
                <h4 style={{ fontWeight: 700, marginBottom: "0.6rem" }}>
                    {TITLES[alert.variant]}
                </h4>
                <p style={{ color: "#555", fontSize: "1.05rem", marginBottom: "2rem" }}>
                    {alert.message}
                </p>
                <Button
                    size="lg"
                    variant={alert.variant === "warning" ? "warning" : alert.variant}
                    onClick={onClose}
                    style={{ minWidth: "120px" }}
                >
                    OK
                </Button>
            </div>
        </div>
    );
}
