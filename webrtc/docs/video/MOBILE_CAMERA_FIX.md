# Mobile Camera Black Tile — Root Cause and Fix

## The Bug

On mobile Chrome, the local camera tile displayed a black screen in the video conference. The camera was working — the desktop admin could see the mobile user's face in the remote tile, and the DeviceSettingsDialog preview worked correctly on the same device. Only the local self-view tile was black on mobile Chrome.

## Why Previous Fixes Failed

Four attempts were made before identifying the structural root cause:

1. **`loadedmetadata` guard** — waited for the event before calling `play()`. The event never fired because `srcObject` wasn't set yet.
2. **Moved `srcObject` assignment before audio processing** — changed ordering so the raw stream was assigned before `applyRnnoiseToStream`. Still black.
3. **Moved `srcObject` + `play()` before awaited audio calls** — same premise, different ordering. Still black.
4. **Mirrored DeviceSettingsDialog stream handling** — processed audio first, then assigned srcObject. Still black.

All four attempts treated this as a timing or ordering problem. The real issue was structural.

## Root Cause

The grid-mode `<video>` element was unconditionally rendered from the component's first render — before any stream existed:

```tsx
// Before: element is in the DOM from t=0, srcObject=null
<video ref={localVideoRef} autoPlay playsInline muted ... />
```

Camera acquisition is asynchronous (1–3 seconds). By the time `.then()` ran and called `el.srcObject = stream`, the media element had already been sitting in a no-source state. **Mobile Chrome's media pipeline does not reliably recover from this.** The element stays black even after srcObject is assigned.

This is a known mobile Chrome quirk: a `<video>` element that was mounted empty and later receives `srcObject` imperatively sometimes never displays, even though the stream is valid.

## Why DeviceSettingsDialog Worked

The preview `<video>` in `DeviceSettingsDialog` only mounts *after* the stream is acquired. The callback ref sets `srcObject` synchronously at mount time — the element never exists in a no-source state. Mobile Chrome renders it correctly.

## The Fix

Four coordinated changes in `VideoConference.tsx`:

### 1. `localStreamReady` state flag

```typescript
const [localStreamReady, setLocalStreamReady] = useState(false);
```

Gates the render of the local `<video>` element.

### 2. `setLocalStreamReady(true)` in the stream acquisition callback

```typescript
localStreamRef.current = stream;
setLocalStreamReady(true);  // triggers re-render; <video> now mounts
```

This fires only after the full processed stream (with RNNoise / voice enhancement applied) is stored in `localStreamRef.current`.

### 3. `attachLocalVideo` callback ref

```typescript
const attachLocalVideo = useCallback((el: HTMLVideoElement | null) => {
  (localVideoRef as React.MutableRefObject<HTMLVideoElement | null>).current = el;
  if (!el || !localStreamRef.current) return;
  el.srcObject = localStreamRef.current;
  el.muted = true;
  el.play().catch(console.warn);
}, [localVideoRef, localStreamRef]);
```

A React callback ref fires synchronously when the element enters the DOM. Because `localStreamReady` gates the render, `localStreamRef.current` is already set by the time `attachLocalVideo` runs — so `srcObject` is assigned in the same microtask the element is mounted.

### 4. Conditional render on both local video elements

```tsx
// ThumbnailTile (spotlight strip) and grid mode tile:
{localStreamReady && (
  <video ref={attachLocalVideo} autoPlay playsInline muted
    style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
)}
```

The screen-share spotlight `<video>` is left on the original `localVideoRef` ref — its `srcObject` is managed directly by `startScreenShare`/`stopScreenShare`.

## Why This Works

- **Element never exists in a no-source state.** By the time the `<video>` enters the DOM, `localStreamRef.current` holds the final processed stream. Mobile Chrome's media pipeline starts with a valid source.
- **`srcObject` is set synchronously on mount** via the callback ref — no setTimeout, no microtask gap, no waiting for a React state flush.
- **Same structural pattern as DeviceSettingsDialog**, which was confirmed working on mobile throughout all five failed attempts.
