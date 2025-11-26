import React, { useEffect, useRef, useState } from 'react';
import { Container, Row, Col } from "react-bootstrap";
import { useNavigate } from 'react-router-dom';
import * as faceapi from 'face-api.js';
import {
    challenges,
    Challenge,
    getRandomChallenge,
    friendlyChallengeText,
    isLookingUp,
    isLookingLeft,
    isLookingRight,
    isEyebrowsRaised,
    isSmiling
  } from '../../../Utils/LivenessUtils';
import axios from 'axios';
import { Camera, CameraType } from 'react-camera-pro';
import {verifyFaces} from '../../../Utils/FaceMatch';
import { useIdState, useLoginState } from '../../../States/AuthStates';
import { SignupFaceProps } from '../../../Props/SignupProps';
import { API_URL } from '../../../../config/api';
import { nip19, getPublicKey } from "nostr-tools";
import { bytesToHex } from "@noble/hashes/utils"; // used to convert challenge to bytes
import { publishBadge } from '../../../Utils/NostrUtilsMan';


const Step3: React.FC<SignupFaceProps> = ({isExisting, onNext}) => {
  const videoRef = useRef<CameraType>(null);
  const navigate = useNavigate();
  const realVideoRef = useRef<HTMLVideoElement | null>(null);
  
  const [currentChallenge, setCurrentChallenge] = useState<Challenge | null>(null);
  const [passedChallenges, setPassedChallenges] = useState<Challenge[]>([]);
  const [isVerified, setIsVerified] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [image, setImage] = useState<string>("");
  const [isfaceVerified, setIsfaceVerified] = useState(false);
  const lastPassedRef = useRef<number>(0);

  const {formData} = useIdState((state) => state);
  const {formData: loginData} = useLoginState((state) => state);
  // const {formData: registerData, clearFormData} = useRegisterState((state) => state);

  useEffect(() => {
    const loadModels = async () => {
      const MODEL_URL = '/models';
      await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL);
      await faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_URL);
      await faceapi.nets.faceExpressionNet.loadFromUri(MODEL_URL);
    };

    loadModels().then(() => {
      const firstChallenge = getRandomChallenge([...challenges]);
      setCurrentChallenge(firstChallenge);
    });
  }, []);

  useEffect(() => {
    const waitForVideo = setInterval(() => {
      const videoEl = document.querySelector('video');
      if (videoEl) {
        realVideoRef.current = videoEl;
        clearInterval(waitForVideo);
      }
    }, 300);

    return () => clearInterval(waitForVideo);
  }, []);

  useEffect(() => {
    if (!currentChallenge || isVerified) return;


    const interval = setInterval(async () => {
      if (!realVideoRef.current) return;

      const detection = await faceapi
        .detectSingleFace(realVideoRef.current, new faceapi.TinyFaceDetectorOptions())
        .withFaceLandmarks(true)
        .withFaceExpressions();

      if (!detection) return;

      const { expressions, landmarks } = detection;
      let passed = false;

      const leftEye = landmarks.getLeftEye();
      // const rightEye = landmarks.getRightEye();

      switch (currentChallenge) {
        case 'smile':
          passed = isSmiling(expressions);
          break;

        case 'look_right':
          passed = isLookingLeft(landmarks);
          break;

        case 'look_left':
          passed = isLookingRight(landmarks);
          break;

        case 'raise_eyebrows': {
            passed = isEyebrowsRaised(leftEye, landmarks.getLeftEyeBrow());
          break;
        }

        case 'look_up': {
          passed = isLookingUp(landmarks);
          break;
        }
      }

      const now = Date.now();
      if (
        passed &&
        now - lastPassedRef.current > 1000 &&
        !passedChallenges.includes(currentChallenge)
      ) {
        lastPassedRef.current = now;
        setPassedChallenges((prev) => {
            const updated = [...prev, currentChallenge];
  
            if (updated.length >= 3) {
              setIsVerified(true);
              setCurrentChallenge(null);
            } else {
              const remaining = challenges.filter(c => !updated.includes(c));
              const nextChallenge = getRandomChallenge(remaining);
              setCurrentChallenge(nextChallenge);
            }
            return updated;
          });
      }
    }, 300);

    return () => clearInterval(interval);
  }, [currentChallenge, passedChallenges, isVerified]);

  useEffect(() => {
    if (isVerified && videoRef.current) {
      setCountdown(5); // Start countdown
  
      const countdownInterval = setInterval(() => {
        setCountdown((prev) => {
          if (prev !== null && prev > 1) return prev - 1;
          clearInterval(countdownInterval);
          return 0;
        });
      }, 1000);
  
      const photoTimer = setTimeout(() => {
        const photo = videoRef.current?.takePhoto();
        if (typeof photo === 'string') {
          setImage(photo);
          console.log("📸 Photo taken after verification:", photo);
        } else {
          console.error("takePhoto returned unexpected format:", photo);
        }
        setCountdown(null); // Clear countdown display
      }, 5000);
  
      return () => {
        clearTimeout(photoTimer);
        clearInterval(countdownInterval);
        setCountdown(null);
      };
    }
  }, [isVerified]);

  useEffect(() => {
    const FaceMatchVerification = async () => {
      const distance = await verifyFaces(image, formData.id)
      console.log("📸 Distance:", distance);
      setIsfaceVerified(distance < 0.5)
    }
  
    if (image && formData.id) {
      FaceMatchVerification()
    }
  }, [image])

  const handleSubmit = async() => {
    console.log("isfaceVerified", isfaceVerified)
    if (isfaceVerified) {
      try{
        console.log("isExisting", isExisting)
        if(isExisting){
          console.log("handling is existing")
          console.log("loginData", loginData.nsec)
          const decodedNsec = nip19.decode(loginData.nsec);
          console.log("decodedNsec", decodedNsec.data)

          if (decodedNsec.type !== "nsec") {
            alert("Invalid Nsec");
            return;
          }
          

          const privKeyRaw = decodedNsec.data;
          const privKeyHex = typeof privKeyRaw === "string" ? privKeyRaw : bytesToHex(privKeyRaw);
          const pubkeyHex = getPublicKey(privKeyRaw);
          const npub = nip19.npubEncode(pubkeyHex);

          console.log("npub", npub)

          const badge = await axios.post(`${API_URL}/api/badge`, {
            content: "",
            kind: 10777,
            created_at: Math.floor(Date.now() / 1000),
            pubkey: pubkeyHex,
            tags: [],
          })

          const response = await axios.post(`${API_URL}/api/user_promote`, {
            npub,
          })


          console.log("badge", badge.data)
          console.log("response", response.data)

          await publishBadge(loginData.nsec, badge.data)

          // navigate("/admin");
        }
        else{
          console.log("handling is existing")
          onNext?.();
        }
      }catch (error){
        console.error("Signup failed:", error);
        alert('Signup failed')
      }
    }
  }
  

  return (
    <Container fluid className="d-flex justify-content-center align-items-center vh-100">
      <Row className="w-100 justify-content-center">
        <Col xs={12} md={10} lg={8} xl={6} className="border border-dark rounded p-4 text-center">
          <h3>Face Verification</h3>

          {image !== ""  ? (
            <img src={image} alt="Face" style={{ width: '100%', maxWidth: '100%', aspectRatio: '16 / 9' }} />
          ) : (
            <Camera
            ref={videoRef}
            facingMode="environment"
            aspectRatio={16 / 9}
            errorMessages={errMessages}
            />
          )}

          {isfaceVerified ? (
            <>
            <h3>Face Verification successful!</h3>
            <button onClick={handleSubmit}>Submit</button>
            </>
          ):(
            <>
            <h3>Face Verification failed!</h3>
            <button disabled>Submit</button>
            </>
          )}


          {isVerified ? (
            <>
              {countdown !== null && !image && (
                <div className="my-3">
                  <h2 className="display-4 text-warning">{countdown}</h2>
                  <p>Look straight into the camera</p>
                  <p className="text-muted">Taking photo in {countdown} second{countdown !== 1 ? 's' : ''}...</p>
                </div>
              )}
            </>
          ) : (
            <>
              <h4>
                Challenge: {currentChallenge ? friendlyChallengeText(currentChallenge) : 'Loading...'}
              </h4>
              <p>Completed Challenges: {passedChallenges.length} / 3</p>
            </>
          )}
        </Col>
      </Row>
    </Container>
  );
};

export default Step3;

const errMessages: any = {
  noCameraAccessible: <label className='text-light d-block p-0 text-center'>{"No camera device accessible! Permission denied."}</label>,
  permissionDenied: <label className='text-light d-block text-center'>{"Permission denied. Please refresh and give camera permission."}</label>,
  switchCamera: <label className='text-light d-block text-center'>{"It is not possible to switch camera to different one because there is only one video device accessible."}</label>,
  canvas: <label className='text-light d-block text-center'>{"Canvas is not supported."}</label>
};

