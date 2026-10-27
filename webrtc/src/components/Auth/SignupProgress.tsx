import { Box, Button, CircularProgress, Typography } from "@mui/material";
import CancelIcon from "@mui/icons-material/Cancel";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";

export type SignupStepStatus = "pending" | "active" | "done" | "failed";

export interface SignupStepStatuses {
    save: SignupStepStatus;
    profile: SignupStepStatus;
}

const SAVE_LABELS: Record<SignupStepStatus, string> = {
    pending: "Saving your account",
    active: "Saving your account…",
    done: "Account saved",
    failed: "Couldn't save your account",
};

const PROFILE_LABELS: Record<SignupStepStatus, string> = {
    pending: "Publishing your profile",
    active: "Publishing your profile…",
    done: "Profile published",
    failed: "Couldn't publish your profile",
};

function StepIcon({ status }: { status: SignupStepStatus }) {
    if (status === "done") return <CheckCircleIcon sx={{ fontSize: 22, color: "success.main" }} />;
    if (status === "failed") return <CancelIcon sx={{ fontSize: 22, color: "error.main" }} />;
    if (status === "active") return <CircularProgress size={18} />;
    return <RadioButtonUncheckedIcon sx={{ fontSize: 22, color: "text.disabled" }} />;
}

/**
 * The "Creating your account" checklist on the client and lawyer signup screens: the steps
 * that are really running, ticked off as they finish, with Try again beside the one that failed.
 */
export default function SignupProgress({
    usingSignInKey,
    statuses,
    onRetry,
}: {
    usingSignInKey: boolean;
    statuses: SignupStepStatuses;
    onRetry: () => void;
}) {
    const steps: { label: string; status: SignupStepStatus }[] = [
        { label: usingSignInKey ? "Using the key you signed in with" : "Secret key made", status: "done" },
        { label: SAVE_LABELS[statuses.save], status: statuses.save },
        { label: PROFILE_LABELS[statuses.profile], status: statuses.profile },
    ];

    return (
        <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, display: "flex", flexDirection: "column", gap: 1.5 }}>
            {steps.map((step, index) => (
                <Box component="li" key={index} sx={{ display: "flex", alignItems: "center", gap: 1.5, minHeight: 32 }}>
                    <Box sx={{ width: 22, display: "flex", justifyContent: "center", flexShrink: 0 }}>
                        <StepIcon status={step.status} />
                    </Box>
                    <Typography
                        variant="body2"
                        sx={{
                            flex: 1,
                            fontWeight: step.status === "active" || step.status === "failed" ? 700 : 400,
                            color: step.status === "failed" ? "error.main" : step.status === "pending" ? "text.secondary" : "text.primary",
                        }}
                    >
                        {step.label}
                    </Typography>
                    {step.status === "failed" && (
                        <Button
                            size="small"
                            variant="outlined"
                            color="inherit"
                            onClick={onRetry}
                            sx={{ borderRadius: 5, textTransform: "uppercase", letterSpacing: "0.06em", fontSize: "0.7rem", flexShrink: 0 }}
                        >
                            Try again
                        </Button>
                    )}
                </Box>
            ))}
        </Box>
    );
}
