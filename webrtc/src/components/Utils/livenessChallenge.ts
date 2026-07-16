import { useEffect, useRef, useState } from "react";
import * as faceapi from "face-api.js";
import { CameraType } from "react-camera-pro";
import {
    challenges,
    Challenge,
    getRandomChallenge,
    friendlyChallengeText,
    isLookingUp,
    isLookingLeft,
    isLookingRight,
    isEyebrowsRaised,
    isSmiling,
} from "./LivenessUtils";

// Camera expects strings — JSX labels caused TS error 2322
export const cameraErrorMessages = {
    noCameraAccessible: "No camera device accessible. Permission denied.",
    permissionDenied: "Permission denied. Please refresh and grant camera access.",
    switchCamera: "Cannot switch camera — only one video device is accessible.",
    canvas: "Canvas is not supported.",
};

export type LivenessPhase = "loading" | "ready" | "active" | "retry";

/**
 * Runs the liveness-challenge state machine (model loading, 3 random challenges,
 * get-ready interstitial, countdown, photo capture) and hands back the captured
 * photo once done. Extracted from faceVerification.tsx so account creation can
 * run the challenge before a reference photo exists to face-match against —
 * this hook only produces a photo, it never compares faces.
 */
export function useLivenessChallenge() {
    const videoRef = useRef<CameraType>(null);
    const realVideoRef = useRef<HTMLVideoElement | null>(null);
    const lastPassedRef = useRef<number>(0);

    const [phase, setPhase] = useState<LivenessPhase>("loading");
    const [currentChallenge, setCurrentChallenge] = useState<Challenge | null>(null);
    const [passedChallenges, setPassedChallenges] = useState<Challenge[]>([]);
    const [isVerified, setIsVerified] = useState(false);
    const [countdown, setCountdown] = useState<number | null>(null);
    const [image, setImage] = useState<string>("");
    const [challengeFeedback, setChallengeFeedback] = useState<"pass" | null>(null);
    const [getReadyPhase, setGetReadyPhase] = useState(false);

    useEffect(() => {
        const loadModels = async () => {
            const MODEL_URL = "/models";
            await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL);
            await faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_URL);
            await faceapi.nets.faceExpressionNet.loadFromUri(MODEL_URL);
        };

        loadModels().then(() => {
            setCurrentChallenge(getRandomChallenge([...challenges]));
            setPhase("ready");
        });
    }, []);

    useEffect(() => {
        // Gate on "active" — detection must not run until the lawyer clicks "I'm Ready"
        if (!currentChallenge || isVerified || phase !== "active") return;

        const interval = setInterval(async () => {
            // Re-query each tick: Camera remounts when phase transitions to "active"
            if (!realVideoRef.current || !document.body.contains(realVideoRef.current)) {
                realVideoRef.current = document.querySelector("video");
                if (!realVideoRef.current) return;
            }
            if (realVideoRef.current.readyState < 2) return;

            const detection = await faceapi
                .detectSingleFace(realVideoRef.current, new faceapi.TinyFaceDetectorOptions())
                .withFaceLandmarks(true)
                .withFaceExpressions();

            if (!detection) return;

            const { expressions, landmarks } = detection;
            let passed = false;
            const leftEye = landmarks.getLeftEye();

            switch (currentChallenge) {
                case "smile":
                    passed = isSmiling(expressions);
                    break;
                case "look_right":
                    passed = isLookingLeft(landmarks);
                    break;
                case "look_left":
                    passed = isLookingRight(landmarks);
                    break;
                case "raise_eyebrows":
                    passed = isEyebrowsRaised(leftEye, landmarks.getLeftEyeBrow());
                    break;
                case "look_up":
                    passed = isLookingUp(landmarks);
                    break;
            }

            const now = Date.now();
            if (passed && now - lastPassedRef.current > 1000 && !passedChallenges.includes(currentChallenge)) {
                lastPassedRef.current = now;
                // Flash green for 600ms before advancing — Doherty Threshold
                setChallengeFeedback("pass");
                setTimeout(() => setChallengeFeedback(null), 600);

                setPassedChallenges((prev) => {
                    const updated = [...prev, currentChallenge];
                    if (updated.length >= 3) {
                        setIsVerified(true);
                        setCurrentChallenge(null);
                    } else {
                        const remaining = challenges.filter(c => !updated.includes(c));
                        setCurrentChallenge(getRandomChallenge(remaining));
                    }
                    return updated;
                });
            }
        }, 300);

        return () => clearInterval(interval);
    }, [currentChallenge, passedChallenges, isVerified, phase]);

    useEffect(() => {
        if (!isVerified || !videoRef.current) return;

        // Show a 1.5s "get ready" overlay so the user can read the hold-still
        // instruction before the countdown begins.
        setGetReadyPhase(true);

        let countdownInterval: ReturnType<typeof setInterval>;
        let photoTimer: ReturnType<typeof setTimeout>;

        const getReadyTimer = setTimeout(() => {
            setGetReadyPhase(false);
            setCountdown(5);

            countdownInterval = setInterval(() => {
                setCountdown((prev) => {
                    if (prev !== null && prev > 1) return prev - 1;
                    clearInterval(countdownInterval);
                    return 0;
                });
            }, 1000);

            photoTimer = setTimeout(() => {
                const photo = videoRef.current?.takePhoto();
                if (typeof photo === "string") {
                    setImage(photo);
                } else {
                    // takePhoto returned unexpected format — show mid-session retry
                    setPhase("retry");
                }
                setCountdown(null);
            }, 5000);
        }, 1500);

        return () => {
            clearTimeout(getReadyTimer);
            clearInterval(countdownInterval);
            clearTimeout(photoTimer);
            setGetReadyPhase(false);
            setCountdown(null);
        };
    }, [isVerified]);

    const start = () => setPhase("active");

    const reset = () => {
        setCurrentChallenge(getRandomChallenge([...challenges]));
        setPassedChallenges([]);
        setIsVerified(false);
        setGetReadyPhase(false);
        setCountdown(null);
        setImage("");
        setChallengeFeedback(null);
        setPhase("ready");
    };

    return {
        videoRef,
        phase,
        currentChallenge,
        passedChallenges,
        isVerified,
        countdown,
        image,
        challengeFeedback,
        getReadyPhase,
        friendlyChallengeText,
        start,
        reset,
    };
}
