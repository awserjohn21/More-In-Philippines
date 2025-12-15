import { useState, ChangeEvent, FormEvent } from "react";
import { Accordion, Button, Form, Image } from "react-bootstrap";
import { FaUserCog } from "react-icons/fa";
// import { sha256 } from "@noble/hashes/sha256";
import axios from "axios";

import { API_URL } from "../../../config/api";
import { publishMetadata } from "../../Utils/NostrUtilsMan";
import { publishMetadataExtension, uploadBlossomExt } from "../../Utils/NostrUtilsExt";
import { useNostrState } from "../../States/NostrStates";

interface Props {
    name: string;
    setName: (v: string) => void;
    picture: string | null;
    setPicture: (v: string | null) => void;
    preview: string | null;
    setPreview: (v: string | null) => void;
    lnUrl: string;
    setLnUrl: (v: string) => void;
    bio: string;
    setBio: (v: string) => void;
}


export default function AccountSettings({ name, setName, picture, setPicture, preview, setPreview, bio, setBio, lnUrl, setLnUrl }: Props) {
    const {serverType} = useNostrState();
    const [file, setFile] = useState<File | null>(null);

    const handleImageChange = (e: ChangeEvent<HTMLInputElement>) => {
        const f = e.target.files?.[0];
        if (f) {
            setFile(f);
            setPreview(URL.createObjectURL(f));
        }
    };

    const uploadS3 = async (file: File) => {
        // 1️⃣ STEP 1 — Get the presigned upload URL
        const res = await axios.post(`${API_URL}/api/upload`, { file_type: file.type }, {
            withCredentials: true,
        });
    
        const { upload_url, file_url } = res.data;
    
        // 2️⃣ STEP 2 — Upload to S3 using the signed URL
        await axios.put(upload_url, file, {
            headers: {
                "Content-Type": file.type,
            },
        });
    
        // 3️⃣ STEP 3 — Return final URL stored in S3
        return file_url;
    };
    
    

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();

        try {
            let uploadedUrl = picture;

            if (file) {
                const formData = new FormData();
                formData.append("file", file);
                
                if(serverType == 'blossom'){
                    console.log("Uploading via blossom");
                    uploadedUrl = await uploadBlossomExt(file);
                    console.log("UploadedURL");
                }else if(serverType == 's3'){
                    console.log("Uploading via s3");
                    uploadedUrl = await uploadS3(file);
                    console.log("UploadedURL");
                }
            }

            const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
            const signerType = accountInfo.signerType;
            
            if (signerType === "nip-07") {
                await publishMetadataExtension(name, bio, lnUrl, uploadedUrl || undefined);
            } else {
                const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
                await publishMetadata(accountInfo.nsec, name, bio, lnUrl, uploadedUrl || undefined);
            }

            alert("Profile updated!");
            setPicture(uploadedUrl || null);

        } catch (err) {
            console.error(err);
            alert("Error updating profile!");
        }
    };

    return (
        <Accordion.Item eventKey="0" className="border rounded-3">
            <Accordion.Header className="pe-4 fw-semibold">
                <FaUserCog className="me-2 text-primary" /> Account Settings
            </Accordion.Header>

            <Accordion.Body className="bg-light">
                <Form onSubmit={handleSubmit}>

                    <Form.Group className="mb-3">
                        <Form.Label>Username</Form.Label>
                        <Form.Control value={name} onChange={(e) => setName(e.target.value)} />
                    </Form.Group>

                    <Form.Group className="mb-3">
                        <Form.Label>Profile Picture</Form.Label>
                        <Form.Control type="file" accept="image/*" onChange={handleImageChange} />
                    </Form.Group>

                    {preview && (
                        <div className="mb-3 text-center">
                            <Image src={preview} roundedCircle width={120} height={120} />
                        </div>
                    )}

                    <Form.Group className="mb-3">
                        <Form.Label>About me</Form.Label>
                        <Form.Control value={bio} onChange={(e) => setBio(e.target.value)} />
                    </Form.Group>

                    <Form.Group className="mb-3">
                        <Form.Label>Lightning URL</Form.Label>
                        <Form.Control value={lnUrl} onChange={(e) => setLnUrl(e.target.value)} />
                    </Form.Group>

                    <Button type="submit">Update Account</Button>
                </Form>
            </Accordion.Body>
        </Accordion.Item>
    );
}
