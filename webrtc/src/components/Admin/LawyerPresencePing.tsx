// Keeps a lawyer shown as online to clients on whatever page of the app they are on, so clients
// see "Join conference" on their card. Without it the button vanished whenever the lawyer left
// the Dashboard. This runs on every lawyer page, on the website and in the phone app.

import { useLawyerPresenceHeartbeat } from "./useLawyerPresenceHeartbeat";

export default function LawyerPresencePing() {
  useLawyerPresenceHeartbeat(true);
  return null;
}
