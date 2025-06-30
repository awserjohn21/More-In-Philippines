// src/utils/faceLivenessUtils.ts
import * as faceapi from 'face-api.js';

export const challenges = ['smile', 'look_left', 'look_right', 'raise_eyebrows', 'blink'] as const;
export type Challenge = typeof challenges[number];

export const getRandomChallenge = (availableChallenges: Challenge[]): Challenge => {
  return availableChallenges[Math.floor(Math.random() * availableChallenges.length)];
};

export const friendlyChallengeText = (challenge: Challenge) => {
  switch (challenge) {
    case 'smile': return 'Smile 😀';
    case 'look_left': return 'Look Left 👈';
    case 'look_right': return 'Look Right 👉';
    case 'raise_eyebrows': return 'Raise Eyebrows 😲';
    case 'blink': return 'Blink 👁️';
  }
};

export const getDistance = (p1: faceapi.Point, p2: faceapi.Point): number => {
  return Math.hypot(p1.x - p2.x, p1.y - p2.y);
};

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

export interface BlinkState {
  frameCounter: React.RefObject<number>;
  isBlinking: React.RefObject<boolean>;
}

export const detectBlink = (
  leftEye: faceapi.Point[],
  rightEye: faceapi.Point[],
  blinkState: BlinkState,
  threshold: number = 0.3,
  consecutiveFrames: number = 2
): boolean => {
  const leftEAR = getEAR(leftEye);
  const rightEAR = getEAR(rightEye);
  const avgEAR = (leftEAR + rightEAR) / 2;

  if (avgEAR < threshold) {
    blinkState.frameCounter.current += 1;
  } else {
    if (blinkState.frameCounter.current >= consecutiveFrames && !blinkState.isBlinking.current) {
      blinkState.isBlinking.current = true;
      blinkState.frameCounter.current = 0;
      return true;
    }
    blinkState.frameCounter.current = 0;
  }

  if (avgEAR >= threshold) {
    blinkState.isBlinking.current = false;
  }

  return false;
};

export const isSmiling = (expressions: faceapi.FaceExpressions): boolean => {
  return expressions.happy > 0.7;
}