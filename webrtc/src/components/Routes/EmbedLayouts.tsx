// Every page inside the MoreInLaw app opens under its organization's name and logo, and a pull
// down loads it again. This runs when the user opens an app page or drags down from its top; if a
// pull does nothing, it is because they typed into a form on that page, which a reload would wipe
// out.

import { Fragment, useEffect, useRef, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { Box } from "@mui/material";
import ProBonoDownloadReminder from "../Screening/ProBonoDownloadReminder";
import LawyerPresencePing from "../Admin/LawyerPresencePing";
import PullToRefreshIndicator from "./PullToRefreshIndicator";
import EmbedOrgHeader from "./EmbedOrgHeader";
import { usePullToRefresh } from "../../hooks/usePullToRefresh";

function PullRefreshOutlet() {
  const { pathname } = useLocation();
  const [refreshKey, setRefreshKey] = useState(0);
  const dirty = useRef(false);
  useEffect(() => { dirty.current = false; }, [pathname, refreshKey]);
  // Remounting reruns every fetch a page makes on open, so no page needs its own refetch.
  // Profile is MoreInLaw - Offline's own page, not one to reload from here.
  const { ref, ...indicator } = usePullToRefresh<HTMLDivElement>(
    () => setRefreshKey((k) => k + 1),
    () => !dirty.current && pathname !== "/app/profile",
  );
  return (
    <Box
      ref={ref}
      onInput={(e) => {
        const t = e.target;
        if (!(t instanceof HTMLInputElement && t.type === "search")) dirty.current = true;
      }}
    >
      <PullToRefreshIndicator {...indicator} />
      <Fragment key={refreshKey}>
        <Outlet />
      </Fragment>
    </Box>
  );
}

// The reminder stays: it warns that approved pro bono forms are about to be removed, which is
// data loss rather than navigation. The top bars and message card are the embedding app's job.
// The organization header comes first and scrolls away with the page: the app's own bar at the
// bottom stays put, and a pinned header would cost every screen its height.
export function EmbedLawyerLayout() {
  return (
    <>
      <EmbedOrgHeader />
      <LawyerPresencePing />
      <ProBonoDownloadReminder alwaysShow />
      <PullRefreshOutlet />
    </>
  );
}

export function EmbedClientLayout() {
  return (
    <>
      <EmbedOrgHeader />
      <PullRefreshOutlet />
    </>
  );
}
