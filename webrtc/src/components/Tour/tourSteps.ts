/**
 * Guided-tour content, and the pure logic for deciding what to show.
 *
 * Steps are anchored to `data-tour` attributes. An anchor that isn't on the current page is
 * skipped rather than pointed at, because these tabs render differently by role, approval
 * state and viewport — a tour that stalls on a missing element is worse than a shorter one.
 */

export type TourRole = "client" | "lawyer" | "paralegal";

export interface TourStep {
  /** Matches `data-tour="..."`. Omitted for a step shown centred, with no anchor. */
  anchor?: string;
  title: string;
  body: string;
}

const CLIENT_STEPS: TourStep[] = [
  {
    title: "Welcome",
    body: "A quick look around — under a minute. You can skip at any point and it won't come back.",
  },
  {
    anchor: "client-tab-home",
    title: "Your dashboard",
    body: "Upcoming consultations and anything waiting on you.",
  },
  {
    anchor: "client-tab-consultations",
    title: "My Consultations",
    body: "Every booking you've made, past and upcoming, with the documents from each session.",
  },
  {
    anchor: "client-tab-messages",
    title: "Messages",
    body: "Talk to your lawyer between sessions. Messages are encrypted.",
  },
  {
    anchor: "tour-notifications",
    title: "Notifications",
    body: "Booking confirmations, pro bono approvals and reschedule requests arrive here.",
  },
  {
    title: "Booking a consultation",
    body:
      "Browse attorneys, pick a time, then apply a pro bono code from your lawyer. " +
      "Paid booking is being worked on and is unavailable for now.",
  },
];

const LAWYER_STEPS: TourStep[] = [
  {
    title: "Welcome",
    body: "You're approved. Here's the quick tour of your side of the platform.",
  },
  {
    anchor: "lawyer-tab-schedule",
    title: "Schedule",
    body: "Set when you're available and block out time. Clients can only book the slots you open.",
  },
  {
    anchor: "lawyer-tab-clients",
    title: "Clients",
    body: "Your bookings, who they're with, and the consultation room for each one.",
  },
  {
    anchor: "lawyer-tab-chat",
    title: "Chat",
    body: "Encrypted messages with your clients outside the consultation room.",
  },
  {
    anchor: "lawyer-tab-counsel",
    title: "Counsel",
    body: "Refer a matter to another lawyer on the platform, or take one referred to you.",
  },
  {
    title: "Pro bono codes",
    body:
      "Generate codes from your profile and give them to clients who need a free consultation. " +
      "Right now that's the only way a booking can be made.",
  },
];

const PARALEGAL_STEPS: TourStep[] = [
  {
    title: "Welcome",
    body: "You've been invited as a paralegal. Here's what you have access to.",
  },
  {
    anchor: "host-tab-lawyers",
    title: "Lawyer Onboarding",
    body: "Review applications and affidavits from lawyers applying to the platform.",
  },
  {
    anchor: "host-tab-schedule",
    title: "Calendar",
    body: "Availability and booked slots across every lawyer, read-only.",
  },
  {
    title: "What you can see",
    body:
      "Your tabs are set by the Host and can change without a new sign-in. " +
      "If a section says it isn't available, that's a permission, not a fault.",
  },
];

const BY_ROLE: Record<TourRole, TourStep[]> = {
  client: CLIENT_STEPS,
  lawyer: LAWYER_STEPS,
  paralegal: PARALEGAL_STEPS,
};

export function stepsForRole(role: string): TourStep[] {
  return BY_ROLE[role as TourRole] ?? [];
}

/** True when the value names a role that has a tour. */
export function isTourRole(role: unknown): role is TourRole {
  return typeof role === "string" && role in BY_ROLE;
}

/**
 * Drops anchored steps whose element isn't present. Unanchored steps always survive, so a
 * tour never becomes empty just because the user started it on an unexpected page.
 */
export function stepsPresentIn(steps: TourStep[], root: ParentNode): TourStep[] {
  return steps.filter(
    (s) => !s.anchor || root.querySelector(`[data-tour="${s.anchor}"]`) !== null,
  );
}
