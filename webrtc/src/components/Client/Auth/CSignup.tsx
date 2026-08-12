import { useState } from "react"
import { Box, Button, Stack, Typography } from "@mui/material"
import { Link, useNavigate, useSearchParams } from "react-router-dom"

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
    // A key that failed login with USER_NOT_FOUND lands here carrying that key rather than
    // an ordinary blank signup visit — ask which account type it should become before
    // showing the (client-only) form below. Dismissed once the user picks Client; picking
    // Lawyer navigates away entirely, so it never needs to be un-dismissed.
    const [chooserDismissed, setChooserDismissed] = useState(false)
    const showChooser = pendingKeyNpub !== null && !chooserDismissed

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
        return (
            <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh" }}>
                <Box sx={{ border: "1px solid", borderColor: "text.primary", borderRadius: 1, p: 4, maxWidth: 420 }}>
                    <h1>Create Account</h1>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                        That key isn't registered on MIL - Online yet. Which kind of account should it become?
                    </Typography>
                    <Stack spacing={2}>
                        <Button variant="contained" onClick={() => setChooserDismissed(true)}>
                            Sign up as Client
                        </Button>
                        <Button
                            variant="outlined"
                            color="inherit"
                            onClick={() =>
                                navigate(redirect ? `/admin/signup?redirect=${encodeURIComponent(redirect)}` : "/admin/signup")
                            }
                        >
                            Sign up as Lawyer
                        </Button>
                    </Stack>
                    <Box sx={{ mt: 3 }}>
                        <Link to="/login">Already have an account?</Link>
                    </Box>
                </Box>
            </Box>
        )
    }

    return(
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh" }}>
            <Box sx={{ border: "1px solid", borderColor: "text.primary", borderRadius: 1, p: 4 }}>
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
            </Box>
        </Box>
    )
}

export default CSignup