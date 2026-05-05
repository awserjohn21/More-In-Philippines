/**
 * Image compression and size-validation utilities.
 *
 * Used while AWS S3 is disabled (PostgreSQL placeholder mode). Images are encoded
 * as base64 data URLs and stored directly in the database, so we compress them to
 * stay within the JSON payload limit set in the backend (currently 10 MB).
 *
 * When S3 is restored: these utilities remain valuable — call them before the
 * presigned PUT upload to reduce S3 storage costs and transfer times.
 */

/**
 * Per-asset compression presets.
 *
 * maxInputMB  — hard rejection limit on the raw file before compression.
 * maxWidthPx  — images wider than this are downscaled (aspect ratio preserved).
 * quality     — JPEG output quality (0–1). Trade-offs:
 *   - affidavit: 0.88 — document text must remain OCR-legible for Gemma screening.
 *   - idCard:    0.85 — face + printed text must be clear for face-api.js matching.
 *   - selfie:    0.82 — face match only, no text; smaller file acceptable.
 *   - profilePic:0.85 — thumbnail display; still needs to look sharp.
 */
export const IMAGE_LIMITS = {
    affidavit:  { maxInputMB: 20, maxWidthPx: 1920, quality: 0.88 },
    idCard:     { maxInputMB: 10, maxWidthPx: 1200, quality: 0.85 },
    selfie:     { maxInputMB: 10, maxWidthPx: 640,  quality: 0.82 },
    profilePic: { maxInputMB: 10, maxWidthPx: 400,  quality: 0.85 },
} as const;

export type ImagePreset = keyof typeof IMAGE_LIMITS;

/**
 * Compress a File or base64 data URL to a JPEG data URL.
 *
 * - If the image is narrower than maxWidthPx, only quality compression is applied.
 * - If the image is wider, it is downscaled proportionally before compression.
 * - Always outputs JPEG regardless of input format (PNG, WEBP, etc.).
 */
export async function compressImage(
    input: File | string,
    maxWidthPx: number,
    quality: number,
): Promise<string> {
    const dataUrl = typeof input === "string" ? input : await fileToDataUrl(input);

    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            let { width, height } = img;
            if (width > maxWidthPx) {
                height = Math.round((height * maxWidthPx) / width);
                width = maxWidthPx;
            }

            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;

            const ctx = canvas.getContext("2d");
            if (!ctx) { reject(new Error("Canvas not supported")); return; }

            ctx.drawImage(img, 0, 0, width, height);
            resolve(canvas.toDataURL("image/jpeg", quality));
        };
        img.onerror = () => reject(new Error("Failed to load image for compression"));
        img.src = dataUrl;
    });
}

/** Read a File as a base64 data URL. */
export function fileToDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload  = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

/** Approximate decoded byte size of a base64 data URL. */
export function base64SizeBytes(dataUrl: string): number {
    const b64 = dataUrl.split(",")[1] ?? dataUrl;
    return Math.round((b64.length * 3) / 4);
}

export function base64SizeMB(dataUrl: string): number {
    return base64SizeBytes(dataUrl) / (1024 * 1024);
}

/**
 * Validate raw file size and then compress using the named preset.
 *
 * Throws a user-friendly Error if the file exceeds maxInputMB before compression.
 * This is the single entry point callers should use — it combines the size guard
 * and the compression step so neither can be accidentally skipped.
 */
export async function validateAndCompress(file: File, preset: ImagePreset): Promise<string> {
    const { maxInputMB, maxWidthPx, quality } = IMAGE_LIMITS[preset];
    const inputMB = file.size / (1024 * 1024);
    if (inputMB > maxInputMB) {
        throw new Error(
            `File is too large (${inputMB.toFixed(1)} MB). ` +
            `Maximum accepted size for this field is ${maxInputMB} MB.`
        );
    }
    return compressImage(file, maxWidthPx, quality);
}
