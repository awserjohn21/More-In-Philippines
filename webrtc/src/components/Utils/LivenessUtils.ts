// src/utils/faceLivenessUtils.ts
import * as faceapi from 'face-api.js';

export const challenges = ['smile', 'look_left', 'look_right', 'raise_eyebrows', 'look_up'] as const;
export type Challenge = typeof challenges[number];

/**
 * Randomly selects a liveness challenge from the provided list.
 * @param availableChallenges - Array of available challenge types
 * @returns A single challenge type
 */
export const getRandomChallenge = (availableChallenges: Challenge[]): Challenge => {
  return availableChallenges[Math.floor(Math.random() * availableChallenges.length)];
};

export const friendlyChallengeText = (challenge: Challenge) => {
  switch (challenge) {
    case 'smile': return 'Smile 😀';
    case 'look_left': return 'Look Left 👈';
    case 'look_right': return 'Look Right 👉';
    case 'raise_eyebrows': return 'Raise Eyebrows 😲';
    case 'look_up': return 'Look Up 👆';
  }
};

/**
 * Calculates the Euclidean distance between two points.
 * @param p1 - First point
 * @param p2 - Second point
 * @returns The distance value
 */
export const getDistance = (p1: faceapi.Point, p2: faceapi.Point): number => {
  return Math.hypot(p1.x - p2.x, p1.y - p2.y);
};

/**
 * Calculates the Eye Aspect Ratio (EAR) for a given eye.
 * Used for detecting blinks.
 * @param eye - Array of 6 points representing the eye landmarks
 * @returns The EAR value
 */
export const getEAR = (eye: faceapi.Point[]): number => {
  const A = getDistance(eye[1], eye[5]);
  const B = getDistance(eye[2], eye[4]);
  const C = getDistance(eye[0], eye[3]);
  return (A + B) / (2.0 * C);
};

export const isLookingLeft = (landmarks: faceapi.FaceLandmarks68): boolean => {
  const nose = landmarks.getNose()[3];
  const leftEye = landmarks.getLeftEye();
  const rightEye = landmarks.getRightEye();
  const midEyeX = (leftEye[0].x + rightEye[rightEye.length - 1].x) / 2;
  return nose.x < midEyeX - 5;
};

export const isLookingRight = (landmarks: faceapi.FaceLandmarks68): boolean => {
  const nose = landmarks.getNose()[3];
  const leftEye = landmarks.getLeftEye();
  const rightEye = landmarks.getRightEye();
  const midEyeX = (leftEye[0].x + rightEye[rightEye.length - 1].x) / 2;
  return nose.x > midEyeX + 5;
};

export const isEyebrowsRaised = (leftEye: faceapi.Point[], leftBrow: faceapi.Point[], threshold: number = 10): boolean => {
  const avgEyeY = leftEye.reduce((sum, pt) => sum + pt.y, 0) / leftEye.length;
  const avgBrowY = leftBrow.reduce((sum, pt) => sum + pt.y, 0) / leftBrow.length;
  return avgBrowY < avgEyeY - threshold;
};

export const isSmiling = (expressions: faceapi.FaceExpressions): boolean => {
  return expressions.happy > 0.7;
}

export interface FaceDescriptorSample {
  descriptor: Float32Array;
  box: faceapi.Box;
}

/**
 * Captures a face descriptor + bounding box from the current video frame, for
 * same-session continuity checks (e.g. "is this still the face that passed the
 * gesture challenge?"). Not for cross-photo identity matching — see FaceMatch.ts,
 * which uses the full-precision nets for that.
 */
export const captureFaceDescriptor = async (video: HTMLVideoElement): Promise<FaceDescriptorSample | null> => {
  const detection = await faceapi
    .detectSingleFace(video, new faceapi.TinyFaceDetectorOptions())
    .withFaceLandmarks(true)
    .withFaceDescriptor();
  if (!detection) return null;
  return { descriptor: detection.descriptor, box: detection.detection.box };
};

export const isLookingUp = (landmarks: faceapi.FaceLandmarks68): boolean => {
  const nose = landmarks.getNose()[0];
  const leftEye = landmarks.getLeftEye();
  const rightEye = landmarks.getRightEye();

  const avgEyeY =
    ([...leftEye, ...rightEye].reduce((sum, pt) => sum + pt.y, 0)) /
    (leftEye.length + rightEye.length);

  // Threshold scales with face size: 5% of inter-eye distance is forgiving
  // at any camera distance instead of a fixed pixel value.
  const interEyeDist = getDistance(leftEye[0], rightEye[rightEye.length - 1]);
  const threshold = interEyeDist * 0.05;

  return nose.y < avgEyeY - threshold;
};
