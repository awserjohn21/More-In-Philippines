import { Link, useNavigate } from "react-router-dom";
import { Container, Row, Col, Form } from "react-bootstrap";
import { utf8ToBytes, bytesToHex } from "@noble/hashes/utils"; // used to convert challenge to bytes
import { sha256 } from "@noble/hashes/sha256";
import { nip19, getPublicKey } from "nostr-tools";
import { schnorr } from "@noble/curves/secp256k1";
import axios from "axios";


import { useLoginState } from "../States/AuthStates";

function Login() {
  const { formData, setFormData, clearFormData } = useLoginState((state) => state);
  const navigate = useNavigate();

  const handleInputChange = (
    key: string,
    event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>
  ) => {
    setFormData(key, event.target.value);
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
  
      const challengeResp = await axios.get(`http://localhost:6969/api/login/challenge?npub=${npub}`);
      const challenge: string = challengeResp.data.challenge;
  
      // 🔑 Sign the challenge string directly
      // const challengeBytes = utf8ToBytes(challenge);
      // Hash the challenge with SHA-256

      const challengeHash = sha256(utf8ToBytes(challenge));

      // Sign the challenge
      const sigBytes = await schnorr.sign(challengeHash, privKeyHex); // 64-byte compact
      // const signature = bytesToHex(sigBytes);
      const signature = bytesToHex(sigBytes);

      const verifyResp = await axios.post(
        "http://localhost:6969/api/login/verify",
        {
          npub,
          signature: signature,
        },
        {withCredentials: true}
      );
 
      alert(verifyResp.data.message || "Login successful");

      // Send raw private key to backend for login
      // const response = await axios.post(    
      //   "http://localhost:6969/api/login/verify",
      //   {
      //     nsec: npub,
      //   },
      //   { withCredentials: true }
      // );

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
            <h1>Admin Login</h1>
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
          </Form>
          <Link to="/signup">No account? Sign up here</Link>
        </Col>
      </Row>
    </Container>
  );
}

export default Login;
