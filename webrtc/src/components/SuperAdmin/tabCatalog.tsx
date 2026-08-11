import React from "react";
import GavelIcon from "@mui/icons-material/Gavel";
import AssignmentIcon from "@mui/icons-material/Assignment";
import ConfirmationNumberIcon from "@mui/icons-material/ConfirmationNumber";
import CalendarMonthIcon from "@mui/icons-material/CalendarMonth";
import EventNoteIcon from "@mui/icons-material/EventNote";
import GroupAddIcon from "@mui/icons-material/GroupAdd";
import ArticleIcon from "@mui/icons-material/Article";
import TuneIcon from "@mui/icons-material/Tune";
import MilitaryTechIcon from "@mui/icons-material/MilitaryTech";
import { AuthContextRole } from "../Utils/AuthContext";

/**
 * Leaf module: the code-defined universe of Host Dashboard tabs, their metadata, and the
 * hard authorization CEILING that bounds what the Host-editable `persona_tab_permissions`
 * matrix can grant. Deliberately imports no components (see SuperAdminMain.tsx's
 * TAB_RENDERERS for those) so both SuperAdminMain and TabPermissionsEditor can import this
 * without a cycle.
 *
 * MUST be kept in sync with the Rust ceiling at
 * `webrtc/src-rust/src/components/structs/tab_permissions.rs` (`TAB_ELIGIBILITY`) — see
 * `src/__tests__/hostdashboard/tabEligibility.parity.test.ts`.
 */

export const TAB_ORDER = [
  "lawyers",
  "certifications",
  "tickets",
  "schedule",
  "techadmin_calendar",
  "logs",
  "accounts",
  "tab_permissions",
  "badge",
] as const;

export type TabKey = (typeof TAB_ORDER)[number];

export const TAB_META: Record<TabKey, { label: string; icon: React.ReactNode; path: string }> = {
  lawyers: { label: "Lawyer Onboarding", icon: <GavelIcon />, path: "/superadmin/lawyers" },
  certifications: {
    label: "Indigency Screening",
    icon: <AssignmentIcon />,
    path: "/superadmin/screenings",
  },
  tickets: {
    label: "Support Tickets",
    icon: <ConfirmationNumberIcon />,
    path: "/superadmin/tickets",
  },
  schedule: {
    label: "Schedule Overview",
    icon: <CalendarMonthIcon />,
    path: "/superadmin/schedule",
  },
  techadmin_calendar: {
    label: "Ticket Calendar",
    icon: <EventNoteIcon />,
    path: "/techadmin/calendar",
  },
  accounts: { label: "Account Invites", icon: <GroupAddIcon />, path: "/superadmin/accounts" },
  logs: { label: "Server Logs", icon: <ArticleIcon />, path: "/superadmin/logs" },
  tab_permissions: {
    label: "Tab Permissions",
    icon: <TuneIcon />,
    path: "/superadmin/permissions",
  },
  badge: { label: "My Badge", icon: <MilitaryTechIcon />, path: "/superadmin/badge" },
};

/**
 * Hard, code-defined authorization ceiling. The Host-editable matrix can only RESTRICT
 * within this set; it can never grant outside it. `super_admin` is in every list and is
 * always unconditionally allowed (see TabPermissionsEditor's read-only column) — this array
 * is what the ProtectedRoute `allowedRoles` prop is derived from, so it doubles as coarse
 * defense-in-depth alongside the fine-grained matrix.
 *
 * `accounts` and `tab_permissions` are Super-Admin-only: both are privilege delegation (invite
 * creation; editing this very matrix), so they are deliberately never Host-configurable and are
 * excluded from the TabPermissionsEditor grid (see TabPermissionsEditor.tsx).
 *
 * `"super_admin"` below is the wire role value (matched against `AuthContextRole` and the DB),
 * not the "Host" product/UI term -- see the boundary note on `AuthContextRole` in
 * `Utils/AuthContext.ts` and `webrtc/docs/Change-Code-docs.md`. Left as `super_admin` on
 * purpose: this array is also regexed by `tabEligibility.parity.test.ts` against the Rust
 * `TAB_ELIGIBILITY`, so the two must keep using the identical string.
 */
export const TAB_ELIGIBILITY: Record<TabKey, readonly AuthContextRole[]> = {
  lawyers: ["super_admin", "tech_admin", "paralegal"],
  certifications: ["super_admin", "tech_admin", "paralegal"],
  tickets: ["super_admin", "tech_admin", "paralegal"],
  logs: ["super_admin", "tech_admin", "paralegal"],
  schedule: ["super_admin", "tech_admin", "paralegal"],
  techadmin_calendar: ["super_admin", "tech_admin", "paralegal"],
  badge: ["super_admin", "tech_admin", "paralegal"],
  accounts: ["super_admin"],
  tab_permissions: ["super_admin"],
};

/** Tab keys that are Host-configurable per role (i.e. not Super-Admin-only). Drives the
 * TabPermissionsEditor grid — computed, not a second hardcoded list. */
export const CONFIGURABLE_TAB_KEYS: readonly TabKey[] = TAB_ORDER.filter((key) =>
  TAB_ELIGIBILITY[key].some((role) => role !== "super_admin")
);

/** Per-tab login fallback. Every tab redirects to `/superadmin/login` except
 * `techadmin_calendar`, which is also reachable at `/techadmin/calendar` and falls back to the
 * Tech Admin login (matches today's `Routes.tsx` behavior). */
const FALLBACK_PATH: Partial<Record<TabKey, string>> = {
  techadmin_calendar: "/techadmin/login",
};

/** One entry per Host Dashboard route, used to generate the `Routes.tsx` route list and to
 * keep each route's `allowedRoles` in lockstep with the ceiling. */
export const HOST_ROUTES: Array<{ path: string; tabKey: TabKey; fallbackPath: string }> =
  TAB_ORDER.map((tabKey) => ({
    path: TAB_META[tabKey].path,
    tabKey,
    fallbackPath: FALLBACK_PATH[tabKey] ?? "/superadmin/login",
  }));
