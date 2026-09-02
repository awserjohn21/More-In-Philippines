import { Box, Typography, Button, Stack, Divider } from "@mui/material";
import BadgeIcon from "@mui/icons-material/Badge";
import HistoryEduIcon from "@mui/icons-material/HistoryEdu";
import FaceRetouchingNaturalIcon from "@mui/icons-material/FaceRetouchingNatural";
import { Link } from "react-router-dom";
import { SignupProps } from "../../../Props/SignupProps";

const requirements = [
    {
        icon: <BadgeIcon sx={{ fontSize: 28, color: "#1565c0" }} />,
        bg: "#e3f2fd",
        label: "Lawyer ID Card",
        detail: "A clear photo of your IBP ID. It will be embedded directly into your affidavit document.",
    },
    {
        icon: <HistoryEduIcon sx={{ fontSize: 28, color: "#2e7d32" }} />,
        bg: "#e8f5e9",
        label: "Notary Access",
        detail: "You will print the generated affidavit, sign it, have it notarized and apostilled, then upload the scan.",
    },
    {
        icon: <FaceRetouchingNaturalIcon sx={{ fontSize: 28, color: "#6a1b9a" }} />,
        bg: "#f3e5f5",
        label: "Working Camera",
        detail: "Your face will be matched against your ID card photo to verify your identity before account creation.",
    },
];

const Step1 = ({ onNext }: SignupProps) => {
    return (
        <Box
            sx={{
                minHeight: "100vh",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                bgcolor: "grey.50",
                px: 2,
            }}
        >
            <Box
                sx={{
                    width: "100%",
                    maxWidth: 460,
                    bgcolor: "white",
                    borderRadius: 3,
                    border: "1px solid",
                    borderColor: "divider",
                    p: { xs: 3, sm: 4 },
                    boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
                }}
            >
                <Typography variant="h5" gutterBottom sx={{ fontWeight: 700 }}>
                    Lawyer Signup
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                    Before you begin, make sure you have the following ready.
                </Typography>

                <Stack spacing={2} sx={{ mb: 4 }}>
                    {requirements.map(({ icon, bg, label, detail }) => (
                        <Box
                            key={label}
                            sx={{
                                display: "flex",
                                alignItems: "flex-start",
                                gap: 2,
                            }}
                        >
                            <Box
                                sx={{
                                    width: 52,
                                    height: 52,
                                    borderRadius: 2,
                                    bgcolor: bg,
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    flexShrink: 0,
                                }}
                            >
                                {icon}
                            </Box>
                            <Box>
                                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                                    {label}
                                </Typography>
                                <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.5 }}>
                                    {detail}
                                </Typography>
                            </Box>
                        </Box>
                    ))}
                </Stack>

                <Button
                    variant="contained"
                    fullWidth
                    size="large"
                    onClick={onNext}
                    sx={{ borderRadius: 2, textTransform: "none", fontWeight: 600, mb: 2 }}
                >
                    I'm ready — Start
                </Button>

                <Divider sx={{ mb: 2 }} />

                <Typography variant="caption" color="text.secondary">
                    Already have an account?{" "}
                    <Link to="/admin" style={{ color: "inherit" }}>
                        Log in
                    </Link>
                </Typography>
            </Box>
        </Box>
    );
};

export default Step1;
