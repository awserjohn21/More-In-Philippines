import { useState, ChangeEvent, FormEvent } from "react";
import { Accordion, Button, Form, Image, Row, Col, Card } from "react-bootstrap";
import { FaUserCog } from "react-icons/fa";
import axios from "axios";
import api from "../../Utils/apiClient";
import { API_URL } from "../../../config/api";
import { publishMetadata, uploadBlossom } from "../../Utils/NostrUtilsMan";
import { publishMetadataExtension, uploadBlossomExt } from "../../Utils/NostrUtilsExt";
import { useNostrState } from "../../States/NostrStates";
import { showAlert } from "../../Utils/AlertContext";

interface Props {
  name: string;
  setName: (v: string) => void;
  picture: string | null;
  setPicture: (v: string | null) => void;
  preview: string | null;
  setPreview: (v: string | null) => void;
  banner: string | null;
  setBanner: (v: string | null) => void;
  bannerPreview: string | null;
  setBannerPreview: (v: string | null) => void;
  lnUrl: string;
  setLnUrl: (v: string) => void;
  bio: string;
  setBio: (v: string) => void;
  address: string;
  setAddress: (v: string) => void;
}

/** Profile account section: name, bio, lnUrl, profile/banner image upload (S3 or Blossom), publish to Nostr. */
export default function AccountSettings({
  name,
  setName,
  picture,
  setPicture,
  preview,
  setPreview,
  banner,
  setBanner,
  bannerPreview,
  setBannerPreview,
  bio,
  setBio,
  lnUrl,
  setLnUrl,
  address,
  setAddress,
}: Props) {
  const { serverType } = useNostrState();
  const [file, setFile] = useState<File | null>(null);
  const [bannerFile, setBannerFile] = useState<File | null>(null);

  const defaultProfilePic = "https://i.pinimg.com/736x/90/05/ef/9005ef6f70bb2a49db4c7c60e0185d3e.jpg";
  const defaultBannerPic = "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTK1t1LCBqSBTxyrVY0xy_7fXXi9Sn1GdaSJQ&s";

  /** Sets profile file and preview URL from input. */
  const handleImageChange = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) {
      setFile(f);
      setPreview(URL.createObjectURL(f));
    }
  };

  /** Sets banner file and preview URL from input. */
  const handleBannerChange = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) {
      setBannerFile(f);
      setBannerPreview(URL.createObjectURL(f));
    }
  };

  const uploadS3 = async (file: File) => {
    const res = await api.post(`/api/upload`, { file_type: file.type });
    const { upload_url, file_url } = res.data;
    await axios.put(upload_url, file, { headers: { "Content-Type": file.type } });
    return file_url;
  };

  /** Uploads profile/banner (S3 or Blossom), then publishes kind-0 metadata (extension or nsec). */
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      let uploadedUrl = picture;
      let uploadedBanner = banner;

      const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
      const signerType = accountInfo.signerType;

      // Upload profile picture
      if (file) {
        if (serverType === "blossom" && signerType === "nip-07") uploadedUrl = await uploadBlossomExt(file);
        else if (serverType === "blossom" && signerType === "nsec") uploadedUrl = await uploadBlossom(file, accountInfo.nsec);
        else if (serverType === "s3") uploadedUrl = await uploadS3(file);
      }

      // Upload banner
      if (bannerFile) {
        if (serverType === "blossom" && signerType === "nip-07") uploadedBanner = await uploadBlossomExt(bannerFile);
        else if (serverType === "blossom" && signerType === "nsec") uploadedBanner = await uploadBlossom(bannerFile, accountInfo.nsec);
        else if (serverType === "s3") uploadedBanner = await uploadS3(bannerFile);
      }

      let geocode;
      if (address) {
        geocode = await axios.post(`${API_URL}/api/geocode`, { 
          address: address
         });
      }
      else {
        geocode = null;
      }

      if (signerType === "nip-07") {
        await publishMetadataExtension(name, bio, lnUrl, uploadedUrl || undefined, uploadedBanner || undefined, address, geocode?.data.geohash, geocode?.data.label);
      } else {
        await publishMetadata(accountInfo.nsec, name, bio, lnUrl, uploadedUrl || undefined, uploadedBanner || undefined, address, geocode?.data.geohash, geocode?.data.label);
      }

      showAlert("Profile updated!", "success");
      setPicture(uploadedUrl || null);
      setBanner(uploadedBanner || null);
    } catch (err) {
      console.error(err);
      showAlert("Error updating profile!", "danger");
    }
  };

  return (
    <Accordion.Item eventKey="0" className="border rounded-3">
      <Accordion.Header className="pe-4 fw-semibold">
        <FaUserCog className="me-2 text-primary" /> Account Settings
      </Accordion.Header>

      <Accordion.Body className="bg-light">
          <Card className="shadow-sm border-0">
            {/* Banner */}
            <div className="position-relative">
                <Image
                src={bannerPreview || banner || defaultBannerPic}
                fluid
                className="w-100 rounded-top"
                style={{ maxHeight: "180px", objectFit: "cover" }}
                />
                <Form.Group className="position-absolute top-0 end-0 m-2">
                <Form.Label className="btn btn-sm btn-outline-light">
                    Change Banner
                    <Form.Control type="file" accept="image/*" onChange={handleBannerChange} hidden />
                </Form.Label>
                </Form.Group>

                {/* Profile Picture Overlapping Banner */}
                <div
                className="position-absolute start-50 translate-middle"
                style={{ bottom: -200 }} // Adjust -70 to move it more or less
                >
                <Image
                    src={preview || picture || defaultProfilePic}
                    roundedCircle
                    width={140}
                    height={140}
                    className="border border-3 border-primary"
                />
                <Form.Group className="mt-2 text-center">
                    <Form.Label className="btn btn-outline-primary btn-sm mb-0">
                    Change Picture
                    <Form.Control type="file" accept="image/*" onChange={handleImageChange} hidden />
                    </Form.Label>
                </Form.Group>
                </div>
            </div>

            <Card.Body style={{ paddingTop: "120px" }}> {/* Add padding to account for the overlapping profile picture */}
                <Form onSubmit={handleSubmit}>
                <Row>
                    <Col md={12}>
                    <Form.Group className="mb-3">
                        <Form.Label>Username</Form.Label>
                        <Form.Control value={name} onChange={(e) => setName(e.target.value)} />
                    </Form.Group>

                    <Form.Group className="mb-3">
                        <Form.Label>About Me</Form.Label>
                        <Form.Control value={bio} onChange={(e) => setBio(e.target.value)} as="textarea" rows={3} />
                    </Form.Group>

                    <Form.Group className="mb-3">
                        <Form.Label>Address</Form.Label>
                        <Form.Control value={address} onChange={(e) => setAddress(e.target.value)} />
                    </Form.Group>

                    <Form.Group className="mb-3">
                        <Form.Label>Lightning URL</Form.Label>
                        <Form.Control value={lnUrl} onChange={(e) => setLnUrl(e.target.value)} />
                    </Form.Group>

                    <Button type="submit" variant="primary">
                        Update Profile
                    </Button>
                    </Col>
                </Row>
                </Form>
            </Card.Body>
            </Card>

      </Accordion.Body>
    </Accordion.Item>
  );
}
