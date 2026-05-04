import { Link, useNavigate } from "react-router-dom";
import { Container, Row, Col, Form } from "react-bootstrap";
import { bytesToHex } from "@noble/hashes/utils"; // used to convert challenge to bytes

import { nip19, getPublicKey, getEventHash } from "nostr-tools";
import { schnorr } from "@noble/curves/secp256k1";
import api from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";

import { useLoginState, useTokenState, useAffidavitState } from "../../States/AuthStates";
import { hexToBytes } from "nostr-tools/utils";
import { setNamespacedAccountInfo } from "../../Utils/AuthContext";

/** Admin login page: extension (NIP-07) or manual nsec; verifies with backend and stores token, redirects to dashboard or verification. */
function Login() {
  const { formData, setFormData, clearFormData } = useLoginState((state) => state);
  const { setAccessToken, setAuthContext, setNpub } = useTokenState((state) => state);
  const { setFormData: setAffidavitData } = useAffidavitState((state) => state);
  const navigate = useNavigate();

  /** Updates login form state by key from input event. */
  const handleInputChange = (
    key: string,
    event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => {
    setFormData(key, event.target.value);
  };

  /** Sends npub + signature + event to backend; stores token and redirects to dashboard or verification. */
  const verifyLogin = async (npub: string, signature: string, eventToSign: any) => {
    
    const verifyResp = await api.post(`/api/login/verify_lawyer`, {
      npub,
      signature: signature,
      event: eventToSign
    }, { withCredentials: true });

    

    // Store access token in memory (Zustand store). The token is returned by the server
    // and clients should keep it in-memory (not in cookies) per your requirement.
    if (verifyResp?.data?.token) {
      setAccessToken(verifyResp.data.token);
      // We no longer set cookies for access tokens. Use the in-memory token and
      // the shared API client (with interceptor) to attach the Authorization header.
      // Example: import api from '../../Utils/apiClient' and call api.get(...)
    }
    if (verifyResp?.data?.npub) {
      setNpub(verifyResp.data.npub);
      // Also store in affidavit state so signup wizard can use it without depending on auth state
      setAffidavitData("npub", verifyResp.data.npub);
    }
    setAuthContext("lawyer");

    clearFormData();

    if (verifyResp.data.status === "needs_verification") {
      const redirectNpub = verifyResp.data.npub || npub;
      navigate(`/admin/signup?npub=${encodeURIComponent(redirectNpub)}`);
    } else if (verifyResp.data.status === "pending_approval") {
      showAlert(
        "Your account is pending Super Admin approval. You will receive a Nostr DM at your npub when approved.",
        "warning"
      );
    } else if (verifyResp.data.status === "rejected") {
      const feedbackLine = verifyResp.data.feedback
        ? ` Reason: ${verifyResp.data.feedback}`
        : "";
      showAlert(`Your application was rejected.${feedbackLine}`, "danger");
    } else {
      showAlert(verifyResp.data.message || "Login successful", "success");
      navigate("/admin/dashboard");
    }
    
  };

  /** Fetches challenge from API and builds the event to sign (kind 42069) for login. */
  const eventBuilder = async (pubkeyHex: string, npub: string) => {
    let challenge: string;
  
    try {
  const challengeResp = await api.get(`/api/login/challenge?npub=${npub}`);
      
      console.log("Challenge API response:", challengeResp.data);
      console.log("nsec", formData.nsec)
      // ✅ Validate response structure
      if (!challengeResp.data || typeof challengeResp.data.challenge !== "string") {
        throw new Error("Invalid challenge format from server.");
      }
  
      challenge = challengeResp.data.challenge;
  
    } catch (error: any) {
      console.error("Error fetching login challenge:", error);
  
      let message = "Failed to fetch challenge from server.";
      if (error.response?.data?.message) {
        message += ` Server says: ${error.response.data.message}`;
      } else if (error.message) {
        message += ` ${error.message}`;
      }
  
      throw new Error(message);
    }
  
    // ✅ Construct event safely
    const eventToSign = {
      kind: 42069,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: challenge,
      pubkey: pubkeyHex,
    };
  
    return eventToSign;
  };
  

  /** Uses NIP-07 extension to get pubkey, build and sign event, then verifyLogin. */
  const handleLoginExtension = async () => {
    if (typeof window.nostr === "undefined") {
      showAlert("No Nostr extension found. Please install and enable nos2x or Alby.", "warning");
      return;
    }
  
    try {
      const pubkeyHex = await window.nostr.getPublicKey();
      const npub = nip19.npubEncode(pubkeyHex);
      const eventToSign = await eventBuilder(pubkeyHex, npub);
  
      const signedEvent = await window.nostr.signEvent(eventToSign); // 🔥 this was causing the error

      const accountInfo = {
        pubkey: pubkeyHex,
        signerType: "nip-07"
      }
  
      setNamespacedAccountInfo("lawyer", accountInfo);
  
      await verifyLogin(npub, signedEvent.sig, signedEvent);
    } catch (err) {
      console.error("Extension login failed:", err);
      showAlert("Login via extension failed. Check console for details.", "danger");
    }
  };
  
  

  /** Decodes nsec from form, builds event with challenge, signs with nostr-tools, then verifyLogin. */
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

      setNamespacedAccountInfo("lawyer", accountInfo);


      const unsignedEvent = await eventBuilder(pubkeyHex, npub)
      const eventId = getEventHash(unsignedEvent);
      const eventIdBytes = hexToBytes(eventId);
      const signatureBytes = await schnorr.sign(eventIdBytes, privKeyHex);
      const signatureHex = bytesToHex(signatureBytes);
      const SignedEvent = { ...unsignedEvent, id: eventId, sig: signatureHex}

      await verifyLogin(npub, signatureHex, SignedEvent);

    } catch (error: any) {
      console.error(error.response?.data || error.message);
      showAlert("Login failed: " + (error.response?.data || error.message), "danger");
    }
  };

  return (
    <Container fluid className="d-flex align-items-center justify-content-center vh-100">
      <Row>
        <Col className="border border-dark rounded p-4">
          <button
            className="btn btn-link p-0 mb-3"
            onClick={() => navigate("/login")}
          >
            ← Back
          </button>
          <Form onSubmit={manualLogin} className="d-flex flex-column align-items-center">
            <h1>Lawyer Login</h1>
            <label>Enter Secret Key</label>
            <input
              type="text"
              className="form-control mb-2"
              onChange={(event) => handleInputChange("nsec", event)}
              value={formData.nsec}
            />
            <button type="submit" className="btn btn-primary w-100 mb-2">
              Login
            </button>
            <button type="button" onClick={handleLoginExtension} className="btn btn-primary w-100">USE LOGIN EXTENSION</button>
          </Form>
          <Link to="/admin/signup">No account? Sign up here</Link>
        </Col>
      </Row>
    </Container>
  );
}


export default Login;
