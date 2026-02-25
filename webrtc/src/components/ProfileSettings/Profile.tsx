import { useEffect, useState } from "react";
import { Container, Accordion } from "react-bootstrap";

import { convertToHex, fetchMetadata } from "../Utils/NostrUtilsGlobal";
import api from "../Utils/apiClient";

import AccountSettings from "./components/Account";
import RelaySettings from "./components/Relays";
import AccountKeys from "./components/Keys";
import LightningSettings from "./components/Lightning";
import ServerSettings from "./components/Servers";
import ProBonoCodeManager from "./components/ProBonoCodeManager";


/** Profile page: fetches user and Nostr metadata, shows accordion sections (Account, Relays, Keys, Lightning, Servers, Pro Bono). */
function Profile() {
    const [npub, setNpub] = useState("");
    const [name, setName] = useState("");
    const [picture, setPicture] = useState<string | null>(null);
    const [preview, setPreview] = useState<string | null>(null);
    const [lnUrl, setLnUrl] = useState("");
    const [bio, setBio] = useState("");
    const [lawyerId, setLawyerId] = useState<number | null>(null);
    const [banner, setBanner] = useState<string | null>(null);
    const [bannerPreview, setBannerPreview] = useState<string | null>(null);
    const [address, setAddress] = useState<string>("");


    /** Fetches current user from API and Nostr metadata (name, picture, bio, lud16, banner). */
    useEffect(() => {
        const fetchUser = async () => {
            try {
                const db_result = await api.get(`/db_api/user`);
                console.log("db_user", db_result.data);

                const user = db_result.data.user;
                setNpub(user.npub);
                setLawyerId(user.id);

                const npub = db_result.data.user.npub;
                setNpub(npub);

                const pubkey = convertToHex(npub);
                const metadata = await fetchMetadata(pubkey as string);

                const username = metadata?.display_name || metadata?.name || npub;
                const profilePic = metadata?.picture
                    || "https://www.pngall.com/wp-content/uploads/5/Profile-Male-PNG.png";

                const bio = metadata?.about || "";
                const address = metadata?.address || "";
                const lnUrl = metadata?.lud16 || "";

                const banner = metadata?.banner || "";
                setBanner(banner);

                setBio(bio);
                setLnUrl(lnUrl);
                setAddress(address);
                setName(username);
                setPicture(profilePic);
                setPreview(profilePic);

            } catch (err) {
                console.error(err);
                
            }
        };
        fetchUser();
    }, []);

    return (
        <Container className="bg-white border border-2 border-dark rounded-4 shadow-sm mt-5 p-4"
            style={{ maxWidth: "800px" }}>

            <h1 className="mb-4 text-center fw-bold">Profile Settings</h1>

            <Accordion defaultActiveKey="0" flush>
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
                <RelaySettings />
                <ServerSettings />
                <AccountKeys npub={npub} />
                {/* <LightningSettings /> */}
                <LightningSettings />
                {lawyerId !== null && <ProBonoCodeManager lawyerId={lawyerId} />}

            </Accordion>
        </Container>
    );
}

export default Profile;
