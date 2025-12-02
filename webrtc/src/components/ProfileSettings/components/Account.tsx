import { useState, ChangeEvent, FormEvent } from "react";
import { Accordion, Button, Form, Image } from "react-bootstrap";
import { FaUserCog } from "react-icons/fa";
import { sha256 } from "@noble/hashes/sha256";
import axios from "axios";

import { API_URL } from "../../../config/api";
import { publishMetadata } from "../../Utils/NostrUtilsMan";
import { publishMetadataExtension } from "../../Utils/NostrUtilsExt";

interface Props {
    name: string;
    setName: (v: string) => void;
    picture: string | null;
    setPicture: (v: string | null) => void;
    preview: string | null;
    setPreview: (v: string | null) => void;
}


export default function AccountSettings({ name, setName, picture, setPicture, preview, setPreview }: Props) {
    const [file, setFile] = useState<File | null>(null);

    const blossomUrl = "https://blossom.nostr.build/upload";
    const blossomUrls = [
        
    ]

    const uploadBlossom = async (file: File) =>{
        if (!window.nostr) {
            alert("nos2x extension (NIP-07) not detected.");
            return;
        }

        if (!file) {
            alert("Please select a file first.");
            return;
        }

        try {
            const fileBytes = new Uint8Array(await file.arrayBuffer());

            const sha = sha256(fileBytes);
            const shaHex = Array.from(sha).map((b) => b.toString(16).padStart(2, "0")).join("");

            const pubkey = await window.nostr.getPublicKey();

            const created_at = Math.floor(Date.now() / 1000);
            const expiration = created_at + 3600;

            const unsignedEvent = {
                kind: 24242,
                pubkey,
                created_at,
                content: `Upload ${file.name}`,
                tags: [
                    ["t", "upload"],
                    ["x", shaHex],
                    ["expiration", expiration.toString()],
                ],
            };

            const signedEvent = await window.nostr.signEvent(unsignedEvent);
            const authHeader = btoa(JSON.stringify(signedEvent));

            const response = await axios.put(blossomUrl, file, {
                headers: {
                    "Content-Type": file.type || "application/octet-stream",
                    Authorization: `Nostr ${authHeader}`,
                },
                maxBodyLength: Infinity,
            }); 
            console.log(response);

            return response.data.url
        } catch (error) {
            console.error(error);
        }
    }

    const handleImageChange = (e: ChangeEvent<HTMLInputElement>) => {
        const f = e.target.files?.[0];
        if (f) {
            setFile(f);
            setPreview(URL.createObjectURL(f));
        }
    };

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();

        try {
            let uploadedUrl = picture;

            if (file) {
                const formData = new FormData();
                formData.append("file", file);
                
                // const auth = await createNostrAuthHeader(blossomUrl, "POST", "multipart/form-data"); 

                // const uploadResp = await axios.post(`${API_URL}/api/upload`, formData, {
                //     headers: {
                //         "Content-Type": "multipart/form-data"
                //     },
                //     // withCredentials: true,
                // });

                const uploadResp = await uploadBlossom(file);

                console.log("uploadResp", uploadResp);
                uploadedUrl = uploadResp

                // const res = await axios.post(`${API_URL}/api/upload`, { file_type: file.type });
                // uploadedUrl = res.data.file_url;

                // await axios.put(res.data.upload_url, file, {
                //     headers: { "Content-Type": file.type }
                // });
            }

            const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
            const signerType = accountInfo.signerType;
            
            if (signerType === "nip-07") {
                await publishMetadataExtension(name, uploadedUrl || undefined);
            } else {
                const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
                await publishMetadata(accountInfo.nsec, name, uploadedUrl || undefined);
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

                    <Button type="submit">Update Account</Button>
                </Form>
            </Accordion.Body>
        </Accordion.Item>
    );
}
