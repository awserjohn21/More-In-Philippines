import { useNavigate } from "react-router-dom";
import { Container, Row, Col, Form } from "react-bootstrap";
import { bytesToHex } from "@noble/hashes/utils";
import { nip19, getPublicKey, getEventHash } from "nostr-tools";
import { schnorr } from "@noble/curves/secp256k1";
import { hexToBytes } from "nostr-tools/utils";

import api from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { useLoginState, useTokenState } from "../../States/AuthStates";
import { setNamespacedAccountInfo } from "../../Utils/AuthContext";

/** Super Admin login — manual nsec only. Accounts are seeded directly in the DB. */
function SuperAdminLogin() {
  const { formData, setFormData, clearFormData } = useLoginState((state) => state);
  const { setAccessToken, setAuthContext, setNpub } = useTokenState((state) => state);
  const navigate = useNavigate();

  const handleInputChange = (
    key: string,
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    setFormData(key, event.target.value);
  };

  const manualLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const decodedNsec = nip19.decode(formData.nsec);
      if (decodedNsec.type !== "nsec") {
        showAlert("Invalid nsec", "warning");
        return;
      }

      const privKeyRaw = decodedNsec.data;
      const privKeyHex = typeof privKeyRaw === "string" ? privKeyRaw : bytesToHex(privKeyRaw);
      const pubkeyHex = getPublicKey(privKeyRaw);
      const npub = nip19.npubEncode(pubkeyHex);

      const challengeResp = await api.get(`/api/login/challenge?npub=${npub}`);
      if (!challengeResp.data?.challenge) throw new Error("Invalid challenge from server");
      const challenge: string = challengeResp.data.challenge;

      const eventToSign = {
        kind: 42069,
        created_at: Math.floor(Date.now() / 1000),
        tags: [] as string[][],
        content: challenge,
        pubkey: pubkeyHex,
      };

      const eventId = getEventHash(eventToSign);
      const signatureBytes = await schnorr.sign(hexToBytes(eventId), privKeyHex);
      const signatureHex = bytesToHex(signatureBytes);
      const signedEvent = { ...eventToSign, id: eventId, sig: signatureHex };

      const verifyResp = await api.post("/api/login/verify_super_admin", {
        npub,
        signature: signatureHex,
        event: signedEvent,
      }, { withCredentials: true });

      if (verifyResp.data.status !== "ok") {
        showAlert(verifyResp.data.message || "Login failed", "danger");
        return;
      }

      setAccessToken(verifyResp.data.token);
      setNpub(verifyResp.data.npub);
      setAuthContext("super_admin");

      setNamespacedAccountInfo("super_admin", {
        pubkey: pubkeyHex,
        nsec: formData.nsec,
        signerType: "nsec",
      });

      clearFormData();
      showAlert("Super Admin login successful", "success");
      navigate("/superadmin/lawyers");
    } catch (error: any) {
      console.error(error);
      showAlert("Login failed: " + (error.response?.data?.error || error.message), "danger");
    }
  };

  return (
    <Container fluid className="d-flex align-items-center justify-content-center vh-100">
      <Row>
        <Col className="border border-dark rounded p-4" style={{ minWidth: 360 }}>
          <Form onSubmit={manualLogin} className="d-flex flex-column align-items-center">
            <h2 className="mb-1">Super Admin</h2>
            <p className="text-muted mb-3" style={{ fontSize: "0.85rem" }}>Restricted access</p>
            <label className="align-self-start mb-1">Enter Secret Key (nsec)</label>
            <input
              type="password"
              className="form-control mb-3"
              onChange={(e) => handleInputChange("nsec", e)}
              value={formData.nsec}
              autoComplete="off"
            />
            <button type="submit" className="btn btn-dark w-100">
              Login
            </button>
          </Form>
        </Col>
      </Row>
    </Container>
  );
}

export default SuperAdminLogin;
