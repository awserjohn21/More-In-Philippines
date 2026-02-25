import * as faceapi from 'face-api.js';

/**
 * Loads face-api models and verifies if two faces match.
 * Detects faces in two base64 images and returns the euclidean distance between their descriptors.
 * @param base64_1 - The first image as a base64 data URL.
 * @param base64_2 - The second image as a base64 data URL.
 * @returns A promise resolving to the distance (0 = identical, higher = different). Returns 1.0 if detection fails.
 */
export async function verifyFaces(base64_1: string, base64_2: string): Promise<number> {
  await faceapi.nets.ssdMobilenetv1.loadFromUri('/models');
  await faceapi.nets.faceLandmark68Net.loadFromUri('/models');
  await faceapi.nets.faceRecognitionNet.loadFromUri('/models');

  /** Converts a base64 data URL to an HTMLImageElement. */
  const base64ToImage = (base64: string): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.src = base64;
      img.onload = () => resolve(img);
      img.onerror = reject;
    });

  const img1 = await base64ToImage(base64_1);
  const img2 = await base64ToImage(base64_2);

  const detection1 = await faceapi
    .detectSingleFace(img1)
    .withFaceLandmarks()
    .withFaceDescriptor();

  const detection2 = await faceapi
    .detectSingleFace(img2)
    .withFaceLandmarks()
    .withFaceDescriptor();

  if (!detection1 || !detection2) {
    console.error('❌ Face not detected in one or both images.');
    return 1.0; // return max distance to indicate failure
  }

  const distance = faceapi.euclideanDistance(
    detection1.descriptor,
    detection2.descriptor
  );

  return distance;
}
