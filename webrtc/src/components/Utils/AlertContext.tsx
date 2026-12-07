import React, { createContext, useCallback, useEffect, useMemo, useState } from "react";
import { Alert as MuiAlert, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Button, Snackbar, ThemeProvider, useTheme } from "@mui/material";
import { useAlertTheme } from "../States/AlertThemeState";

/**
 * Possible visual variants for an alert modal.
 */
export type AlertVariant = "success" | "danger" | "warning" | "info";

/** Represents the current state of an active alert. */
export interface AlertState {
    message: string;
    variant: AlertVariant;
}

type ConfirmHandler = (title: string, text: string, confirmButtonText?: string, cancelButtonText?: string) => Promise<boolean>;
type AlertHandler = (message: string, variant?: AlertVariant) => void;

let externalShowAlert: AlertHandler = (message) => {
    console.warn("AlertProvider not mounted yet. Dropping alert message:", message);
};

let externalShowConfirm: ConfirmHandler = async () => false;

type AlertAnchor = "top" | "bottom";
let externalSetAnchor: (anchor: AlertAnchor) => void = () => {};

/** Where toasts appear. A call sets "top" while on screen, because its buttons fill the bottom. */
export function setAlertAnchor(anchor: AlertAnchor) {
    externalSetAnchor(anchor);
}

/** Shows a Material UI alert with the given message and variant. */
export function showAlert(message: string, variant: AlertVariant = "info") {
    externalShowAlert(message, variant);
}

/** Shows a Material UI confirm dialog and resolves true when confirmed. */
export async function showConfirm(
    title: string,
    text: string,
    confirmButtonText: string = "Yes",
    cancelButtonText: string = "No"
) {
    return externalShowConfirm(title, text, confirmButtonText, cancelButtonText);
}

interface ConfirmState {
    open: boolean;
    title: string;
    text: string;
    confirmButtonText: string;
    cancelButtonText: string;
    resolve?: (value: boolean) => void;
}

interface AlertContextValue {
    showAlert: AlertHandler;
    showConfirm: ConfirmHandler;
}

const AlertContext = createContext<AlertContextValue>({ showAlert, showConfirm });

const variantSeverityMap: Record<AlertVariant, "success" | "error" | "warning" | "info"> = {
    success: "success",
    danger: "error",
    warning: "warning",
    info: "info",
};

export const AlertProvider = ({ children }: { children: React.ReactNode }) => {
    const [toast, setToast] = useState<{ open: boolean; message: string; variant: AlertVariant }>({
        open: false,
        message: "",
        variant: "info",
    });

    const [anchor, setAnchor] = useState<AlertAnchor>("bottom");

    const [confirmState, setConfirmState] = useState<ConfirmState>({
        open: false,
        title: "",
        text: "",
        confirmButtonText: "Yes",
        cancelButtonText: "No",
    });

    const showAlertImpl = useCallback<AlertHandler>((message, variant = "info") => {
        setToast({ open: true, message, variant });
    }, []);

    const showConfirmImpl = useCallback<ConfirmHandler>((title, text, confirmButtonText = "Yes", cancelButtonText = "No") => {
        return new Promise<boolean>((resolve) => {
            setConfirmState({
                open: true,
                title,
                text,
                confirmButtonText,
                cancelButtonText,
                resolve,
            });
        });
    }, []);

    useEffect(() => {
        externalShowAlert = showAlertImpl;
        externalShowConfirm = showConfirmImpl;
        externalSetAnchor = setAnchor;

        return () => {
            externalSetAnchor = () => {};
            externalShowAlert = (message) => {
                console.warn("AlertProvider not mounted yet. Dropping alert message:", message);
            };
            externalShowConfirm = async () => false;
        };
    }, [showAlertImpl, showConfirmImpl]);

    const closeToast = () => {
        setToast((prev) => ({ ...prev, open: false }));
    };

    const closeConfirm = (confirmed: boolean) => {
        confirmState.resolve?.(confirmed);
        setConfirmState((prev) => ({ ...prev, open: false, resolve: undefined }));
    };

    const value = useMemo(
        () => ({ showAlert: showAlertImpl, showConfirm: showConfirmImpl }),
        [showAlertImpl, showConfirmImpl]
    );

    const outerTheme = useTheme();
    const pageTheme = useAlertTheme((s) => s.theme);

    return (
        <AlertContext.Provider value={value}>
            {children}

            {/* Always wrapped, so a page theme arriving or leaving never remounts an open dialog. */}
            <ThemeProvider theme={pageTheme ?? outerTheme}>
                <Snackbar
                    open={toast.open}
                    autoHideDuration={4000}
                    onClose={closeToast}
                    anchorOrigin={{ vertical: anchor, horizontal: "center" }}
                    // On a phone the call's timer chip sits at the very top; start just below it.
                    sx={anchor === "top" ? { top: { xs: 52, sm: 24 } } : undefined}
                >
                    <MuiAlert onClose={closeToast} severity={variantSeverityMap[toast.variant]} variant="filled" sx={{ width: "100%" }}>
                        {toast.message}
                    </MuiAlert>
                </Snackbar>

                <Dialog open={confirmState.open} onClose={() => closeConfirm(false)}>
                    <DialogTitle>{confirmState.title}</DialogTitle>
                    <DialogContent>
                        <DialogContentText>{confirmState.text}</DialogContentText>
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={() => closeConfirm(false)} color="inherit">
                            {confirmState.cancelButtonText}
                        </Button>
                        <Button onClick={() => closeConfirm(true)} color="primary" variant="contained" autoFocus>
                            {confirmState.confirmButtonText}
                        </Button>
                    </DialogActions>
                </Dialog>
            </ThemeProvider>
        </AlertContext.Provider>
    );
};