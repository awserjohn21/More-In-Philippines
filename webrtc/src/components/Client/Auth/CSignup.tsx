import { useState } from "react"
import { Box, Typography } from "@mui/material"
import ChevronRightIcon from "@mui/icons-material/ChevronRight"
import { Link, useNavigate, useSearchParams } from "react-router-dom"

import AuthPageShell from "../../Auth/AuthPageShell"
import { useRegisterState, useProfileState, usePendingKeyState } from "../../States/AuthStates"
import { showAlert } from "../../Utils/AlertContext";

const CSignup = () => {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const rawRedirect = searchParams.get("redirect");
    const redirect = rawRedirect?.startsWith("/") ? rawRedirect : null;
    const joiningSession = searchParams.get("role") === "client" && redirect?.startsWith("/session/");
    const {formData, setFormData} = useRegisterState((state) => state)
    const {setFormData: setProfileData} = useProfileState((state) => state)
    const pendingKeyNpub = usePendingKeyState((state) => state.npub)
    // The role picker is now the entry point for every new signup, not just the pending-key
    // handoff — mirrors login's own unification (UnifiedLogin), since otherwise a visitor
    // had to already know whether to land on /signup (client) or /admin/signup (lawyer).
    const [roleChosen, setRoleChosen] = useState<"client" | null>(null)
    const showChooser = roleChosen === null

    const handleInputChange = (key: string, event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
        setFormData(key, event.target.value);
    }

    const handleImageUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = () => {
                setProfileData('profilePic', file);
            };
            reader.readAsDataURL(file);
        }
    }

    const verifyStep1 =  (e: React.FormEvent) => {
        e.preventDefault();
        try{
            if (!formData.name.trim()) {
                showAlert('Please fill in all fields', 'warning')
                return;
            }
            console.log("Moving to next step...")
            navigate(redirect ? `/generatekey?redirect=${encodeURIComponent(redirect)}` : '/generatekey');
        }catch{
            showAlert('Signup failed', 'danger')
        }

    }

    if (showChooser) {
        const goToLawyerSignup = () =>
            navigate(redirect ? `/admin/signup?redirect=${encodeURIComponent(redirect)}` : "/admin/signup");

        const optionRowSx = {
            display: "flex", alignItems: "center", gap: 2, textAlign: "left" as const,
            border: "1px solid", borderColor: "divider", borderRadius: 2, p: 2,
            bgcolor: "action.hover", cursor: "pointer", width: "100%", font: "inherit",
            "&:hover": { borderColor: "primary.main" },
        };
        const avatarSx = {
            width: 44, height: 44, borderRadius: 2, display: "flex", alignItems: "center",
            justifyContent: "center", fontFamily: '"Cormorant Garamond", serif', fontSize: "1.3rem",
            flexShrink: 0,
        };

        return (
            <AuthPageShell maxWidth={480}>
                <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "2rem", color: "text.primary", mb: 0.5 }}>
                    Create an account
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                    {pendingKeyNpub
                        ? "That key isn't registered on MIL - Online yet. How will you be using MIL - Online?"
                        : "How will you be using MIL - Online?"}
                </Typography>

                <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
                    <Box component="button" type="button" onClick={() => setRoleChosen("client")} sx={optionRowSx}>
                        <Box sx={{ ...avatarSx, bgcolor: "brand.surface2", color: "text.secondary" }}>C</Box>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                            <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.1rem" }}>
                                Looking for a lawyer
                            </Typography>
                            <Typography variant="body2" color="text.secondary">
                                Book consultations and track your matters.
                            </Typography>
                        </Box>
                        <ChevronRightIcon sx={{ color: "text.disabled", flexShrink: 0 }} />
                    </Box>

                    <Box component="button" type="button" onClick={goToLawyerSignup} sx={optionRowSx}>
                        <Box sx={{ ...avatarSx, bgcolor: "primary.light", color: "primary.dark" }}>L</Box>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                            <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.1rem" }}>
                                I am a lawyer
                            </Typography>
                            <Typography variant="body2" color="text.secondary">
                                Draft, review, and file for your clients.
                            </Typography>
                        </Box>
                        <ChevronRightIcon sx={{ color: "text.disabled", flexShrink: 0 }} />
                    </Box>
                </Box>

                <Box sx={{ mt: 3, textAlign: "center" }}>
                    <Link to="/login" style={{ color: "inherit", textDecoration: "none" }}>
                        <Typography variant="body2" color="text.secondary">Back to Log in</Typography>
                    </Link>
                </Box>
            </AuthPageShell>
        )
    }

    return(
        <AuthPageShell>
            <Box
                component="form"
                onSubmit={verifyStep1}
                sx={{ display: "flex", flexDirection: "column", alignItems: "center" }}
            >
                <h1>Create Account</h1>
                {joiningSession && (
                    <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", mb: 3 }}>
                        You’re creating a client account to join a private session.
                    </Typography>
                )}
                <label>Name</label>
                <Box component="input" type="text"
                    sx={{ mb: 2, p: 1, width: "100%" }}
                    value={formData.name}
                    onChange={(event: React.ChangeEvent<HTMLInputElement>) => handleInputChange('name', event)}/>

                <label>Profile Picture</label>
                <Box component="input" type="file" accept="image/*"
                    sx={{ mb: 2, p: 1, width: "100%" }}
                    onChange={handleImageUpload}/>

                <button type="submit">Next</button>
            </Box>
            <Link to="/admin">Already have an account?</Link>
        </AuthPageShell>
    )
}

export default CSignup
