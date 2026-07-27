import { useEffect, useState } from "react";
import {
    Box,
    Typography,
    Avatar,
    Tabs,
    Tab,
} from "@mui/material";
import ManageAccountsIcon from "@mui/icons-material/ManageAccounts";
import KeyIcon from "@mui/icons-material/Key";
import RouterIcon from "@mui/icons-material/Router";
import StorageIcon from "@mui/icons-material/Storage";
import BoltIcon from "@mui/icons-material/Bolt";
import CalendarMonthIcon from "@mui/icons-material/CalendarMonth";
import DescriptionIcon from "@mui/icons-material/Description";
import MilitaryTechIcon from "@mui/icons-material/MilitaryTech";

import { convertToHex, fetchMetadata } from "../Utils/NostrUtilsGlobal";
import api from "../Utils/apiClient";

import AccountSettings from "./components/Account";
import RelaySettings from "./components/Relays";
import AccountKeys from "./components/Keys";
import LightningSettings from "./components/Lightning";
import ServerSettings from "./components/Servers";
import ProBonoCodeManager from "./components/ProBonoCodeManager";
import AffidavitStatus from "./components/AffidavitStatus";
import ProfileBadge from "./components/ProfileBadge";

const defaultBannerPic = "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTK1t1LCBqSBTxyrVY0xy_7fXXi9Sn1GdaSJQ&s";
const defaultProfilePic = "https://www.pngall.com/wp-content/uploads/5/Profile-Male-PNG.png";

const tabSx = { textTransform: "none", fontWeight: 600, minHeight: 56 };

/** Profile page: hero identity card + tabbed settings panels. */
function Profile() {
    const [activeTab, setActiveTab] = useState(0);
    const [npub, setNpub] = useState("");
    const [name, setName] = useState("");
    const [picture, setPicture] = useState<string | null>(null);
    const [preview, setPreview] = useState<string | null>(null);
    const [lnUrl, setLnUrl] = useState("");
    const [bio, setBio] = useState("");
    const [lawyerId, setLawyerId] = useState<number | null>(null);
    const [isLawyer, setIsLawyer] = useState(false);
    const [banner, setBanner] = useState<string | null>(null);
    const [bannerPreview, setBannerPreview] = useState<string | null>(null);
    const [address, setAddress] = useState<string>("");

    /** Fetches current user from API and Nostr metadata (name, picture, bio, lud16, banner). */
    useEffect(() => {
        const fetchUser = async () => {
            try {
                const db_result = await api.get(`/db_api/user`);
                const user = db_result.data.user;
                setLawyerId(user.id);
                setIsLawyer(Boolean(user.is_lawyer));

                const userNpub = db_result.data.user.npub;
                setNpub(userNpub);

                const pubkey = convertToHex(userNpub);
                const metadata = await fetchMetadata(pubkey as string);

                const username = metadata?.display_name || metadata?.name || userNpub;
                const profilePic = metadata?.picture || defaultProfilePic;

                setBanner(metadata?.banner || "");
                setBio(metadata?.about || "");
                setLnUrl(metadata?.lud16 || "");
                setAddress(metadata?.address || "");
                setName(username);
                setPicture(profilePic);
                setPreview(profilePic);
            } catch (err) {
                console.error(err);
            }
        };
        fetchUser();
    }, []);

    const truncatedNpub = npub
        ? `${npub.slice(0, 12)}…${npub.slice(-8)}`
        : "";

    return (
        <Box sx={{ minHeight: "100vh", bgcolor: "grey.50", py: 5 }}>
            <Box sx={{ maxWidth: 800, mx: "auto", px: { xs: 2, sm: 3 } }}>
                {/* Hero card */}
                <Box
                    sx={{
                        bgcolor: "background.paper",
                        borderRadius: 3,
                        overflow: "hidden",
                        boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
                        mb: 2,
                    }}
                >
                    <Box
                        component="img"
                        src={bannerPreview || banner || defaultBannerPic}
                        sx={{
                            width: "100%",
                            height: 160,
                            objectFit: "cover",
                            display: "block",
                        }}
                    />
                    <Box sx={{ textAlign: "center", mt: -7, pb: 3 }}>
                        <Avatar
                            src={preview || picture || defaultProfilePic}
                            sx={{
                                width: 100,
                                height: 100,
                                border: "4px solid",
                                borderColor: "background.paper",
                                mx: "auto",
                                boxShadow: "0 2px 12px rgba(0,0,0,0.12)",
                            }}
                        />
                        <Typography variant="h6" sx={{ fontWeight: 700, mt: 1 }}>
                            {name || "Loading…"}
                        </Typography>
                        {truncatedNpub && (
                            <Typography
                                variant="caption"
                                color="text.secondary"
                                sx={{ fontFamily: "monospace" }}
                            >
                                {truncatedNpub}
                            </Typography>
                        )}
                    </Box>
                </Box>

                {/* Settings card */}
                <Box
                    sx={{
                        bgcolor: "background.paper",
                        borderRadius: 3,
                        boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
                    }}
                >
                    <Tabs
                        value={activeTab}
                        onChange={(_, v) => setActiveTab(v)}
                        variant="scrollable"
                        scrollButtons="auto"
                        sx={{ borderBottom: 1, borderColor: "divider", px: 2 }}
                    >
                        <Tab icon={<ManageAccountsIcon />} iconPosition="start" label="Account" sx={tabSx} />
                        <Tab icon={<KeyIcon />} iconPosition="start" label="Keys" sx={tabSx} />
                        <Tab icon={<RouterIcon />} iconPosition="start" label="Relays" sx={tabSx} />
                        <Tab icon={<StorageIcon />} iconPosition="start" label="Servers" sx={tabSx} />
                        <Tab icon={<BoltIcon />} iconPosition="start" label="Lightning" sx={tabSx} />
                        {/* Badge is lawyer-only: the end-user badge was removed 2026-07-24.
                            Safe to gate positionally — Badge is the last tab a client would
                            see, and the two tabs after it are already isLawyer-gated, so
                            hiding it shifts no indices for either role. */}
                        {isLawyer && (
                            <Tab icon={<MilitaryTechIcon />} iconPosition="start" label="Badge" sx={tabSx} />
                        )}
                        {isLawyer && (
                            <Tab icon={<CalendarMonthIcon />} iconPosition="start" label="Pro Bono" sx={tabSx} />
                        )}
                        {isLawyer && (
                            <Tab icon={<DescriptionIcon />} iconPosition="start" label="Verification" sx={tabSx} />
                        )}
                    </Tabs>

                    <Box sx={{ p: { xs: 3, sm: 4 } }}>
                        {activeTab === 0 && (
                            <AccountSettings
                                name={name}
                                setName={setName}
                                picture={picture}
                                setPicture={setPicture}
                                preview={preview}
                                setPreview={setPreview}
                                lnUrl={lnUrl}
                                setLnUrl={setLnUrl}
                                bio={bio}
                                setBio={setBio}
                                banner={banner}
                                setBanner={setBanner}
                                bannerPreview={bannerPreview}
                                setBannerPreview={setBannerPreview}
                                address={address}
                                setAddress={setAddress}
                            />
                        )}
                        {activeTab === 1 && <AccountKeys npub={npub} />}
                        {activeTab === 2 && <RelaySettings />}
                        {activeTab === 3 && <ServerSettings />}
                        {activeTab === 4 && <LightningSettings />}
                        {activeTab === 5 && isLawyer && <ProfileBadge />}
                        {activeTab === 6 && isLawyer && lawyerId !== null && (
                            <ProBonoCodeManager lawyerId={lawyerId} />
                        )}
                        {activeTab === 7 && isLawyer && (
                            <AffidavitStatus npub={npub} />
                        )}
                    </Box>
                </Box>
            </Box>
        </Box>
    );
}

export default Profile;
