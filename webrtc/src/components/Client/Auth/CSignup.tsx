import { useRef, useState } from "react"
import { Autocomplete, Avatar, Box, Button, Chip, Stack, TextField, Typography } from "@mui/material"
import ChevronRightIcon from "@mui/icons-material/ChevronRight"
import PersonIcon from "@mui/icons-material/Person"
import { Link, useNavigate, useSearchParams } from "react-router-dom"

import AuthPageShell from "../../Auth/AuthPageShell"
import { useRegisterState, useProfileState, usePendingKeyState } from "../../States/AuthStates"
import { showAlert } from "../../Utils/AlertContext";
import { CountryOption, COUNTRIES } from "../../Utils/countries";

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

    const avatarInputRef = useRef<HTMLInputElement>(null)
    const [avatarPreview, setAvatarPreview] = useState<string | null>(null)

    const handleInputChange = (key: string, event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
        setFormData(key, event.target.value);
    }

    const handleImageUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (file) {
            setProfileData('profilePic', file);
            setAvatarPreview(URL.createObjectURL(file));
        }
    }

    const verifyStep1 =  (e: React.FormEvent) => {
        e.preventDefault();
        try{
            if (!formData.name.trim()) {
                showAlert('Please fill in all fields', 'warning')
                return;
            }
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
                        ? "That key isn't registered on MoreInLaw yet. How will you be using MoreInLaw?"
                        : "How will you be using MoreInLaw?"}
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
        <AuthPageShell maxWidth={480}>
            <Chip label="CLIENT" size="small" variant="outlined" color="info" sx={{ mb: 2, fontWeight: 600, letterSpacing: "0.05em" }} />
            <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "2rem", color: "text.primary", mb: 0.5 }}>
                Sign up
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                {joiningSession
                    ? "You’re creating a client account to join a private session."
                    : "Tell us who you are — we'll generate your Nostr keys next."}
            </Typography>

            <Box component="form" onSubmit={verifyStep1}>
                <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 1, mb: 3 }}>
                    <Avatar
                        src={avatarPreview || undefined}
                        sx={{ width: 96, height: 96, border: "2px solid", borderColor: "primary.main", bgcolor: "brand.surface2" }}
                    >
                        {!avatarPreview && <PersonIcon sx={{ fontSize: 44, color: "text.secondary" }} />}
                    </Avatar>
                    <input ref={avatarInputRef} type="file" accept="image/*" hidden onChange={handleImageUpload} />
                    <Button
                        size="small"
                        variant="outlined"
                        color="inherit"
                        onClick={() => avatarInputRef.current?.click()}
                        sx={{ borderRadius: 5, textTransform: "none", fontSize: "0.75rem" }}
                    >
                        {avatarPreview ? "Change Photo" : "Add Photo (optional)"}
                    </Button>
                </Box>

                <Stack spacing={2}>
                    <TextField
                        label="Full name"
                        size="small"
                        fullWidth
                        value={formData.name}
                        onChange={(event) => handleInputChange('name', event)}
                    />

                    <Autocomplete<CountryOption>
                        options={COUNTRIES}
                        value={COUNTRIES.find(c => c.label === formData.country) ?? null}
                        onChange={(_, val) => setFormData("country", val?.label ?? "")}
                        getOptionLabel={(opt) => opt.label}
                        isOptionEqualToValue={(opt, val) => opt.label === val.label}
                        renderOption={(props, opt) => (
                            <li {...props} key={opt.label}>
                                <span style={{ marginRight: 8, fontSize: "1.2em" }}>{opt.flag}</span>
                                {opt.label}
                            </li>
                        )}
                        renderInput={(params) => <TextField {...params} label="Country" size="small" fullWidth />}
                    />
                </Stack>

                <Box sx={{ display: "flex", gap: 1.5, mt: 3 }}>
                    <Button
                        variant="outlined"
                        color="inherit"
                        onClick={() => setRoleChosen(null)}
                        sx={{ borderRadius: 5, textTransform: "uppercase", letterSpacing: "0.08em", fontSize: "0.78rem", px: 3 }}
                    >
                        Back
                    </Button>
                    <Button
                        type="submit"
                        variant="contained"
                        fullWidth
                        sx={{ borderRadius: 5, textTransform: "uppercase", letterSpacing: "0.08em", fontWeight: 700 }}
                    >
                        Generate keys →
                    </Button>
                </Box>
            </Box>

            <Box sx={{ mt: 2.5, textAlign: "center" }}>
                <Link to="/login" style={{ color: "inherit", textDecoration: "none" }}>
                    <Typography variant="body2" color="text.secondary">Back to Log in</Typography>
                </Link>
            </Box>
        </AuthPageShell>
    )
}

export default CSignup
