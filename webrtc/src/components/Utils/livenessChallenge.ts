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
    captureFaceDescriptor,
    FaceDescriptorSample,
} from "./LivenessUtils";
import {
    FlashStepColor,
    FlashSample,
    generateFlashSequence,
    sampleFaceRegion,
    scoreFlashResponse,
    FLASH_SAMPLE_AT_MS,
} from "./livenessFlash";

// Camera expects strings — JSX labels caused TS error 2322
export const cameraErrorMessages = {
    noCameraAccessible: "No camera device accessible. Permission denied.",
    permissionDenied: "Permission denied. Please refresh and grant camera access.",
    switchCamera: "Cannot switch camera — only one video device is accessible.",
    canvas: "Canvas is not supported.",
};

export type LivenessPhase = "loading" | "ready" | "active" | "retry";

// Max euclidean distance allowed between the descriptor captured right after
// gestures finish and the one captured at final photo time. Same "same
// person" threshold FaceMatch.ts already uses for photo-vs-ID matching —
// no reason for this one to be any stricter.
const DESCRIPTOR_CONTINUITY_THRESHOLD = 0.5;
// Capture attempts allowed (per gesture-pass) before falling back to the
// existing non-silent "retry" screen. Retries only re-run the descriptor +
// flash capture step — the 3 gestures already passed are never re-asked for.
const MAX_CONSECUTIVE_FAILURES = 2;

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
    const [flashColor, setFlashColor] = useState<FlashStepColor | null>(null);
    const [consecutiveFailures, setConsecutiveFailures] = useState(0);
    const [retrying, setRetrying] = useState(false);
    const flashCanvasRef = useRef<HTMLCanvasElement | null>(null);

    useEffect(() => {
        const loadModels = async () => {
            const MODEL_URL = "/models";
            await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL);
            await faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_URL);
            await faceapi.nets.faceExpressionNet.loadFromUri(MODEL_URL);
            // Needed for withFaceDescriptor() — the descriptor-continuity check.
            await faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL);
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

        let cancelled = false;
        const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

        // A gesture pass alone doesn't prove the same face is still in frame at
        // capture time — someone could finish the gestures, then swap in a
        // printed/screen photo before a blind timer fires. This pipeline closes
        // that gap with two checks that must both pass before a photo is kept:
        // (A) a face-descriptor comparison between "gestures just finished" and
        // "photo captured" (same live face, not swapped), and (B) a randomized
        // full-screen color-flash sequence whose reflected color in the face
        // region must correlate with what was actually flashed (a static photo
        // won't respond to the screen's light the way a real face does).
        //
        // A failure here doesn't mean the gestures were fake — lighting, a
        // stray blink, or a slow webcam can trip it too. So a retry only
        // re-runs the flash/capture step (a freshly randomized flash sequence),
        // never the 3 gestures already passed, and it says so out loud via
        // `retrying` instead of silently resetting.
        //
        // Crucially, a retry does NOT re-capture the baseline. Baseline is
        // captured exactly once, tied to the instant the gestures were
        // confirmed (see runVerificationPipeline). If a retry captured a fresh
        // baseline instead, whatever is in front of the camera at that moment —
        // which, after a failed attempt, could simply be the same prop an
        // attacker swapped in and is still holding — would silently become the
        // new "ground truth". That defeats continuity after exactly one retry:
        // attempt 1 fails honestly (baseline = real face, final = swapped
        // photo, mismatch), but attempt 2's "fresh" baseline would just be the
        // photo again, matching its own final capture perfectly. Reusing the
        // one original baseline across every retry closes that.
        const attemptCapture = async (
            baseline: FaceDescriptorSample,
            attemptIndex: number
        ): Promise<boolean> => {
            if (attemptIndex === 0) {
                setGetReadyPhase(true);
                await delay(1500);
                if (cancelled) return true;
                setGetReadyPhase(false);
            } else {
                setRetrying(true);
                await delay(900);
                if (cancelled) return true;
                setRetrying(false);
            }

            if (!realVideoRef.current || realVideoRef.current.readyState < 2) return false;

            if (!flashCanvasRef.current) {
                flashCanvasRef.current = document.createElement("canvas");
            }
            const sequence = generateFlashSequence();
            const samples: (FlashSample | null)[] = [];

            for (const step of sequence) {
                if (cancelled) return true;
                setFlashColor(step.color);
                // Sample EARLY in the step — just after the colour finishes
                // sweeping and the sensor catches up, but before the camera's
                // auto white balance has time to cancel the colour cast. Reading
                // at the end of the step measures AWB's correction, not the light.
                await delay(FLASH_SAMPLE_AT_MS);
                if (cancelled) return true;

                samples.push(
                    realVideoRef.current
                        ? sampleFaceRegion(realVideoRef.current, baseline.box, flashCanvasRef.current, step.color)
                        : null
                );
                await delay(Math.max(step.durationMs - FLASH_SAMPLE_AT_MS, 0));
            }
            if (cancelled) return true;
            setFlashColor(null);

            if (!realVideoRef.current || realVideoRef.current.readyState < 2) return false;

            const final = await captureFaceDescriptor(realVideoRef.current);
            const photo = videoRef.current?.takePhoto();
            if (cancelled) return true;
            if (!final) return false;

            const continuityDistance = faceapi.euclideanDistance(baseline.descriptor, final.descriptor);
            const flashResult = scoreFlashResponse(sequence, samples);
            const continuityPassed = continuityDistance < DESCRIPTOR_CONTINUITY_THRESHOLD;

            if (!continuityPassed || !flashResult.pass) {
                // Which check failed is not shown to the user (it would tell an
                // attacker what to work around) but it must be debuggable —
                // otherwise a tuning problem is indistinguishable from a spoof.
                // console.warn, not debug: Chrome hides verbose logs by default.
                console.warn(
                    "[liveness] capture rejected —",
                    `continuity ${continuityDistance.toFixed(3)} (limit ${DESCRIPTOR_CONTINUITY_THRESHOLD}, ${continuityPassed ? "ok" : "FAILED"});`,
                    `flash confidence ${flashResult.confidence.toFixed(2)} (${flashResult.pass ? "ok" : "FAILED"});`,
                    `samples ${samples.filter(Boolean).length}/${samples.length}`
                );
                // Per-colour share deltas plus the raw channel values behind
                // them: deltas alone can't distinguish "the screen's light never
                // reached the face" from "the light landed but scoring rejected
                // it". These are the numbers to tune MIN_SHARE_DELTA and
                // FLASH_OPACITY against on real hardware.
                console.table(
                    flashResult.details.map((d) => ({
                        colour: d.color,
                        dRed: +d.dr.toFixed(4),
                        dGreen: +d.dg.toFixed(4),
                        dBlue: +d.db.toFixed(4),
                        correlated: d.ok,
                        note: d.reason ?? "",
                    }))
                );
                console.table(
                    sequence.map((step, i) => ({
                        step: step.color,
                        ms: Math.round(step.durationMs),
                        rawR: samples[i] ? Math.round(samples[i]!.r) : null,
                        rawG: samples[i] ? Math.round(samples[i]!.g) : null,
                        rawB: samples[i] ? Math.round(samples[i]!.b) : null,
                    }))
                );
                return false;
            }

            if (typeof photo === "string") {
                setImage(photo);
                return true;
            }
            // takePhoto returned an unexpected format — a capture/device glitch,
            // not a failed check, so it doesn't count against the attempt budget.
            setPhase("retry");
            return true;
        };

        const runVerificationPipeline = async () => {
            if (!realVideoRef.current || realVideoRef.current.readyState < 2) {
                setPhase("retry");
                return;
            }

            // Captured exactly once, immediately, with nothing shown to the user
            // first — this is the one frame every retry gets checked against.
            // See attemptCapture's comment for why it must never be recaptured.
            const baseline = await captureFaceDescriptor(realVideoRef.current);
            if (cancelled) return;
            if (!baseline) {
                // No trustworthy anchor to check anything against — back to the
                // full gesture challenge rather than a same-anchor retry.
                setPhase("retry");
                return;
            }

            for (let attempt = 0; attempt < MAX_CONSECUTIVE_FAILURES; attempt++) {
                const succeeded = await attemptCapture(baseline, attempt);
                if (cancelled) return;

                if (succeeded) {
                    setConsecutiveFailures(0);
                    return;
                }
                setConsecutiveFailures(attempt + 1);
            }

            // Exhausted the in-session retry budget without touching the
            // gestures — now it's the existing, non-silent "retry" screen,
            // which resets everything (gestures included) if the user retries.
            setFlashColor(null);
            setPhase("retry");
        };

        runVerificationPipeline();

        return () => {
            cancelled = true;
            setFlashColor(null);
            setGetReadyPhase(false);
            setRetrying(false);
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
        setFlashColor(null);
        setConsecutiveFailures(0);
        setRetrying(false);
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
        flashColor,
        consecutiveFailures,
        retrying,
        friendlyChallengeText,
        start,
        reset,
    };
}
