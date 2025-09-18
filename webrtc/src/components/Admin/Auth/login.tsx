import { Link, useNavigate } from "react-router-dom";
import { Container, Row, Col, Form } from "react-bootstrap";
import { utf8ToBytes, bytesToHex } from "@noble/hashes/utils"; // used to convert challenge to bytes
import { sha256 } from "@noble/hashes/sha256";
import { nip19, getPublicKey, getEventHash } from "nostr-tools";
// import { WindowNostr } from 'nostr-tools/nip07'
import { schnorr } from "@noble/curves/secp256k1";
import axios from "axios";
import { API_URL } from "../../../config/api";

import { useLoginState } from "../../States/AuthStates";
import { hexToBytes } from "nostr-tools/utils";

function Login() {
  const { formData, setFormData, clearFormData } = useLoginState((state) => state);
  const navigate = useNavigate();

  const handleInputChange = (
    key: string,
    event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => {
    setFormData(key, event.target.value);
  };

  const handleLoginExtension = async () => {
    console.log(window.nostr);

    if (typeof window.nostr === "undefined") {
      alert("No Nostr extension found. Please install and enable nos2x or Alby.");
      return;
    }
  
    const pubkeyHex = await window.nostr.getPublicKey();
    const npub = nip19.npubEncode(pubkeyHex);
  
    // Request challenge from backend
    const challengeResp = await axios.get(`${API_URL}/api/login/challenge?npub=${npub}`);
    const challenge: string = challengeResp.data.challenge;
  
    // Create event object for signing
    const eventToSign = {
      kind: 22242,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: challenge,
      pubkey: pubkeyHex,
    };
    
    const signedEvent = await window.nostr.signEvent(eventToSign);
    
    // signedEvent may only have { sig: string }
    
    const verifyResp = await axios.post(
      `${API_URL}/api/login/verify`,
      {
        npub,
        signature: signedEvent.sig,
        event: eventToSign
      },
      { withCredentials: true }
    );
    
  
    alert(verifyResp.data.message || "Login successful");
    navigate("/admin/dashboard");
  };
  

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const decodedNsec = nip19.decode(formData.nsec);
      if (decodedNsec.type !== "nsec") {
        alert("Invalid Nsec");
        return;
      }
  
      const privKeyRaw = decodedNsec.data;
      const privKeyHex = typeof privKeyRaw === "string" ? privKeyRaw : bytesToHex(privKeyRaw);

      const pubkeyHex = getPublicKey(privKeyRaw);
      const npub = nip19.npubEncode(pubkeyHex);
  
      const challengeResp = await axios.get(`${API_URL}/api/login/challenge?npub=${npub}`);
      const challenge: string = challengeResp.data.challenge;

      // Build event object
      const unsignedEvent = {
        kind: 22242,
        created_at: Math.floor(Date.now() / 1000),
        tags: [],
        content: challenge,
        pubkey: pubkeyHex,
      };

      const eventId = getEventHash(unsignedEvent);

      const eventIdBytes = hexToBytes(eventId);

      const signatureBytes = await schnorr.sign(eventIdBytes, privKeyHex);

      const signatureHex = bytesToHex(signatureBytes);

      const SignedEvent = {
        ...unsignedEvent,
        id: eventId,
        sig: signatureHex,
      }
  
      // 🔑 Sign the challenge string directly
      // const challengeBytes = utf8ToBytes(challenge);
      // Hash the challenge with SHA-256

      // Sign the challenge
      // 64-byte compact
      // const signature = bytesToHex(sigBytes);
      

      const verifyResp = await axios.post(
        `${API_URL}/api/login/verify`,
        {
          npub,
          signature: signatureHex,
          event: SignedEvent
        },
        {withCredentials: true}
      );
 
      alert(verifyResp.data.message || "Login successful");
      console.log("verifyResp", verifyResp.data);

      // console.log(response.data);
    // alert("Login successful");
      clearFormData();
      navigate("/admin/dashboard");
    } catch (error: any) {
      console.error(error.response?.data || error.message);
      alert("Login failed: " + (error.response?.data || error.message));
    }
  };

  return (
    <Container fluid className="d-flex align-items-center justify-content-center vh-100">
      <Row>
        <Col className="border border-dark rounded p-4">
          <Form onSubmit={login} className="d-flex flex-column align-items-center">
            <h1>Lawyer Login</h1>
            <label>Enter Secret Key</label>
            <input
              type="text"
              className="form-control mb-2"
              onChange={(event) => handleInputChange("nsec", event)}
              value={formData.nsec || ""}
            />
            <button type="submit" className="btn btn-primary w-100">
              Login
            </button>
            <button onClick={handleLoginExtension} className="btn btn-primary w-100">USE LOGIN EXTENSION</button>
          </Form>
          <Link to="/admin/signup">No account? Sign up here</Link>
        </Col>
      </Row>
    </Container>
  );
}

export default Login;
