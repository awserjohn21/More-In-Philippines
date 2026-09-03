# 🎥 Chrome Device Detection Fix on Linux Debian — Device Settings in Video Conference

**📅 Date resolved:** May 11, 2026 <br>
**🌐 Affected browsers:** Google Chrome, Chromium, Brave, Edge (all Chromium-based) <br>
**✅ Platform confirmed working:** Linux Debian, Windows 11 <br>
**📁 Files changed:** `webrtc/src/components/Video/DeviceSettingsDialog.tsx`, `webrtc/src/components/Video/VideoConference.tsx` <br>
**🔖 Commit:** `e5f4c18` — `fix(device-settings): fix Chrome camera/mic detection and stale device-ID handling`

---

## 🧾 Quick Summary (Non-Technical)

When attorneys and staff opened **Device Settings** during a video session on Chrome, the camera showed a black screen and all device dropdowns were empty. Firefox worked fine. The fix is now live — Chrome on Linux Debian works the same as Firefox.

**💡 What caused it, in plain terms:** Think of the camera and microphone on Linux like a one-seat car — only one driver at a time. The app was accidentally trying to put two drivers in it simultaneously. On Windows and Mac, the car has an invisible valet who handles that gracefully. On Linux, the car locks both doors and refuses. The fix teaches the app to let the first driver out before the second one gets in.

**🟢 No action is required from users.** No reinstalls, no OS changes, no browser settings to adjust.

---

## 🔴 What Was Broken

When an attorney or staff member clicked **Device Settings** inside a video session on Chrome, the camera preview showed a black screen and the dropdowns for camera, microphone, and speaker were empty. An error message appeared saying the device could not be accessed. Firefox worked fine with the exact same setup.

---

## 🐧 Why It Only Broke on Linux Debian (Not Windows, Android, or Apple)

Chrome's "one stream at a time" rule exists on **all platforms**, but on Windows, Android, and Apple, the OS media layer quietly absorbs the conflict. On Linux, it does not.

| Platform | Audio subsystem | Camera subsystem | Behavior on double-access |
| --- | --- | --- | --- |
| 🐧 **Linux Debian** | ALSA / PulseAudio / PipeWire | V4L2 (Video4Linux2) | Hard error — device is physically locked, no sharing |
| 🪟 **Windows 11** | WASAPI (shared mode by default) | Media Foundation / DirectShow | Allows multiple consumers; OS multiplexes the device |
| 🤖 **Android** | AudioRecord API | camera2 API | OS brokers concurrent access; Chrome mobile pipeline is separate |
| 🍎 **macOS / iOS** | CoreAudio (shared by default) | AVFoundation | Concurrent access is built into the framework |

On Linux, Chrome accesses the camera through **V4L2**, which can only be held open by one process at a time. When a session was already live (with noise cancellation's AudioContext attached to the mic), Chrome's second `getUserMedia` call from Device Settings hit that OS-level lock. The kernel returned "device busy," Chrome surfaced it as `NotFoundError`, and the dialog showed empty dropdowns.

On Windows and macOS, the OS audio layer runs in shared mode — multiple grabs to the same device are multiplexed invisibly. Android Chrome uses an entirely separate media pipeline that never touches V4L2 or PulseAudio. The bug was latent everywhere; **Linux was the only environment strict enough to expose it.**

---

## 🔬 Technical Root Cause (Three Layered Issues)

**1. 🔁 Double `getUserMedia` conflict**
Chrome enforces exclusive device access. The old code held a permission stream open while `startPreview` made a second call to the same camera and mic. Chrome blocked both. Firefox is permissive and allowed it, masking the bug.

**2. ⏳ Chrome's post-stop device lock**
After `track.stop()`, Chrome holds an invisible ~200ms lock before the device is available again. The old code called `getUserMedia` immediately after stopping, hitting that lock every time a user switched devices in the dropdowns.

**3. 🪪 Stale device ID with `exact` constraint**
The conference room was requesting devices by their exact saved ID. Chrome's device IDs can change between sessions (it uses virtual `"default"` IDs), so an exact match would fail and the entire video stream would refuse to start.

---

## 🛠️ What Was Fixed (Two TypeScript Files Only)

### `DeviceSettingsDialog.tsx` — the Device Settings screen

**Two-branch strategy on open:**

| Situation | Old behavior | New behavior |
| --- | --- | --- |
| Already in a session (camera/mic in use) | Tried to grab devices again → Chrome blocked it | Reads the existing session stream directly — no second grab, no conflict |
| No active session | Grabbed devices, held them open, grabbed again → conflict | Grabs once for permission, **stops** it, **waits 400ms** for Chrome's lock to expire, then grabs once for preview |

**⏱️ Device-switch delay:**
When a user changes camera or mic in the dropdowns, the code waits **300ms** after stopping the old preview before starting the new one, clearing Chrome's exclusive lock window.

**💬 Specific error messages:**
Instead of a generic "could not access" message, users now see actionable guidance:

- `NotAllowedError` → "Click the camera icon in your browser's address bar and allow access."
- `NotFoundError` → "No camera or microphone was found. Connect a device and try again."
- `NotReadableError` / `TrackStartError` → "Camera or microphone is in use by another application. Close other apps and try again."
- `AbortError` → "Device access was interrupted. Please reopen Device Settings."
- `OverconstrainedError` → "Selected device is no longer available. Reopen settings to refresh."
- `TypeError` → "Ensure the page is loaded over HTTPS."

### `VideoConference.tsx` — the main video room

Changed the device ID constraint from `exact` to `ideal`:

```text
Before:  deviceId: { exact: savedDeviceId }   ← fails hard if ID changed or is stale
After:   deviceId: { ideal: savedDeviceId }   ← uses best match, falls back gracefully
```

---

## 🔒 What Was Not Touched

- 🦀 Rust WebSocket server (`src-rust/`) — no changes.
- 🦊 Firefox behavior — unchanged, no regression.
- 🖥️ OS configuration — no system-level changes required on any workstation.

---

## 🕵️ Why This Was Hard to Diagnose

The error (`NotFoundError: Requested device not found`) looked exactly like a missing or misconfigured hardware device — pointing suspicion at the OS, the USB mic, PipeWire, and Chrome's sandbox. All of those were investigated and ruled out. Only after confirming that the same Chrome browser on Windows 11 worked fine did the investigation narrow to the web app's own device access pattern.

The PipeWire/PulseAudio and `chrome://flags` investigation was not wasted — it was the necessary process of eliminating OS-level causes before identifying the real one.
