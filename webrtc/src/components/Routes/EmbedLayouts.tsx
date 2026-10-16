import { Outlet } from "react-router-dom";
import ProBonoDownloadReminder from "../Screening/ProBonoDownloadReminder";

// The reminder stays: it warns that approved pro bono forms are about to be removed, which is
// data loss rather than navigation. The top bars and message card are the embedding app's job.
export function EmbedLawyerLayout() {
  return (
    <>
      <ProBonoDownloadReminder />
      <Outlet />
    </>
  );
}

export function EmbedClientLayout() {
  return <Outlet />;
}
