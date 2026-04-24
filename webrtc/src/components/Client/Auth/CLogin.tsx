import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Container, Row, Col, Form } from "react-bootstrap";
import { bytesToHex } from "@noble/hashes/utils"; // used to convert challenge to bytes
import { nip19, getPublicKey, getEventHash } from "nostr-tools";
// import { WindowNostr } from 'nostr-tools/nip07'
import { schnorr } from "@noble/curves/secp256k1";
import api from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";

import { useLoginState, useTokenState } from "../../States/AuthStates";
import { hexToBytes } from "nostr-tools/utils";
import { setNamespacedAccountInfo } from "../../Utils/AuthContext";

/** Client login: extension (NIP-07) or manual nsec; verifies with backend and redirects to /home. */
function CLogin() {
  const { formData, setFormData, clearFormData } = useLoginState((state) => state);
  const { setAccessToken, setAuthContext } = useTokenState((state) => state);
  const navigate = useNavigate();
  const [role, setRole] = useState<"client" | "lawyer" | null>(null);

  /** Updates login form state by key. */
  const handleInputChange = (
    key: string,
    event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => {
    setFormData(key, event.target.value);
  };

  /** Sends npub/signature/event to backend, clears form, then navigates to /home. */
  const verifyLogin = async (npub: string, signature: string, eventToSign: any) => {
    
    const verifyResp = await api.post(`/api/login/verify`, { npub, signature: signature, event: eventToSign }, { withCredentials: true });

    if (verifyResp?.data?.token) {
      setAccessToken(verifyResp.data.token);
    }
    setAuthContext("client");

    clearFormData();
    showAlert(verifyResp.data.message || "Login successful", "success");
    navigate("/home");
  };

  /** Fetches challenge and builds kind-22242 event for signing. */
  const eventBuilder = async (pubkeyHex: string, npub: string) => {
    // Request challenge from backend
  const challengeResp = await api.get(`/api/login/challenge?npub=${npub}`);
  const challenge: string = challengeResp.data.challenge;


    // Create event object for signing
    const eventToSign = {
      kind: 22242,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: challenge,
      pubkey: pubkeyHex,
    };
    
    return eventToSign
  };

  /** Uses NIP-07 to get pubkey, build/sign event, then verifyLogin and store accountInfo. */
  const handleLoginExtension = async () => {
    console.log(window.nostr);

    if (typeof window.nostr === "undefined") {
      showAlert("No Nostr extension found. Please install and enable nos2x or Alby.", "warning");
      return;
    }
  
    const pubkeyHex = await window.nostr.getPublicKey();
    const npub = nip19.npubEncode(pubkeyHex);
    const eventToSign = await eventBuilder(pubkeyHex, npub)
    const signedEvent = await window.nostr.signEvent(eventToSign);

    const accountInfo = {
      pubkey: pubkeyHex,
      signerType: "nip-07"
    }

    setNamespacedAccountInfo("client", accountInfo);
    
    await verifyLogin(npub, signedEvent.sig, eventToSign);

  };
  

  /** Decodes nsec, builds/signs event with nostr-tools, verifyLogin, stores accountInfo. */
  const manualLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const decodedNsec = nip19.decode(formData.nsec);
      if (decodedNsec.type !== "nsec") {
        showAlert("Invalid Nsec", "warning");
        return;
      }
  
      const privKeyRaw = decodedNsec.data;
      const privKeyHex = typeof privKeyRaw === "string" ? privKeyRaw : bytesToHex(privKeyRaw);
      const pubkeyHex = getPublicKey(privKeyRaw);
      const npub = nip19.npubEncode(pubkeyHex);

      const accountInfo = {
        pubkey: pubkeyHex,
        nsec: formData.nsec,
        signerType: "nsec"
      }

      setNamespacedAccountInfo("client", accountInfo);
  
      const unsignedEvent = await eventBuilder(pubkeyHex, npub)
      const eventId = getEventHash(unsignedEvent);
      const eventIdBytes = hexToBytes(eventId);
      const signatureBytes = await schnorr.sign(eventIdBytes, privKeyHex);
      const signatureHex = bytesToHex(signatureBytes);
      const SignedEvent = {...unsignedEvent, id: eventId, sig: signatureHex}
      
      await verifyLogin(npub, signatureHex, SignedEvent);

    } catch (error: any) {
      console.error(error.response?.data || error.message);
      showAlert("Login failed: " + (error.response?.data || error.message), "danger");
    }
  };

  if (role === null) {
    return (
      <Container fluid className="d-flex align-items-center justify-content-center vh-100">
        <Row>
          <Col className="border border-dark rounded p-4 text-center" style={{ minWidth: "320px" }}>
            <h1 className="mb-4">Login</h1>
            <p className="mb-3">Who are you logging in as?</p>
            <button
              className="btn btn-primary w-100 mb-3"
              onClick={() => setRole("client")}
            >
              Login as Client
            </button>
            <button
              className="btn btn-secondary w-100"
              onClick={() => navigate("/admin")}
            >
              Login as Lawyer
            </button>
            <Link to="/" className="d-block mt-3 text-center">← Back to Home</Link>
          </Col>
        </Row>
      </Container>
    );
  }

  return (
    <Container fluid className="d-flex align-items-center justify-content-center vh-100">
      <Row>
        <Col className="border border-dark rounded p-4">
          <button
            className="btn btn-link p-0 mb-3"
            onClick={() => setRole(null)}
          >
            ← Back
          </button>
          <Form onSubmit={manualLogin} className="d-flex flex-column align-items-center">
            <h1>Login</h1>
            <label>Enter NSEC</label>
            <input
              type="text"
              className="form-control mb-2"
              onChange={(event) => handleInputChange("nsec", event)}
              value={formData.nsec || ""}
            />
            <button type="submit" className="btn btn-primary w-100 mb-2">
              Login
            </button>
            <button type="button" onClick={handleLoginExtension} className="btn btn-primary w-100">USE LOGIN EXTENSION</button>
          </Form>
          <Link to="/signup">No account? Sign up here</Link>
        </Col>
      </Row>
    </Container>
  );
}

export default CLogin;
