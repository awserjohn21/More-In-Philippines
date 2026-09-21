// Per-room mic/camera enabled preference, set in JoinSessionPreview's pre-join
// dialog and read by VideoConference on join — so a participant who muted
// before clicking Start actually joins muted, instead of the session always
// acquiring media enabled regardless of that choice.
export interface StoredDevicePreference {
  micEnabled: boolean;
  videoEnabled: boolean;
}

const DEFAULT_PREFERENCE: StoredDevicePreference = { micEnabled: true, videoEnabled: true };

const getRoomDevicePreferenceKey = (roomId: string) => `session.devicePreference.${roomId}`;

export const readStoredDevicePreference = (roomId?: string): StoredDevicePreference => {
  if (!roomId) return DEFAULT_PREFERENCE;
  try {
    const raw = sessionStorage.getItem(getRoomDevicePreferenceKey(roomId));
    if (!raw) return DEFAULT_PREFERENCE;
    const parsed = JSON.parse(raw);
    return {
      micEnabled: typeof parsed.micEnabled === "boolean" ? parsed.micEnabled : true,
      videoEnabled: typeof parsed.videoEnabled === "boolean" ? parsed.videoEnabled : true,
    };
  } catch {
    return DEFAULT_PREFERENCE;
  }
};

export const writeStoredDevicePreference = (roomId: string, preference: StoredDevicePreference) => {
  try {
    sessionStorage.setItem(getRoomDevicePreferenceKey(roomId), JSON.stringify(preference));
  } catch {
    // No-op when sessionStorage is unavailable.
  }
};
