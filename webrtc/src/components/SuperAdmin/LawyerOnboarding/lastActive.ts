// Surfaces the same signal the inactive-lawyer auto-cleanup worker uses, so an admin
// reviewing a lawyer application can see how close it actually is to the inactivity
// threshold instead of only finding out after the account is gone.
// Deliberately doesn't guess the deployment's configured INACTIVE_LAWYER_CLEANUP_DAYS (not
// exposed to the frontend) -- just shows the raw signal. Shared by PendingLawyersList.tsx
// (list view) and LawyerReviewDetail.tsx (the actual approve/reject decision page).
//
// Must mirror lawyer_cleanup_worker::sweep()'s eligibility clock exactly:
// GREATEST(account_created_at, COALESCE(last_login_at, account_created_at)). A lawyer who
// never logged in is still clocked from account creation, not left with no signal at all
// -- otherwise a never-logged-in application 2 days old and one 59 days old (about to be
// auto-deleted) are indistinguishable in this UI.

function effectiveActivityDate(
  lastLoginAt: string | null,
  accountCreatedAt: string | null,
): Date | null {
  const created = accountCreatedAt ? new Date(accountCreatedAt) : null;
  const lastLogin = lastLoginAt ? new Date(lastLoginAt) : null;
  if (!created && !lastLogin) return null;
  if (!created) return lastLogin;
  if (!lastLogin) return created;
  return lastLogin > created ? lastLogin : created;
}

export function daysSince(
  lastLoginAt: string | null,
  accountCreatedAt: string | null = null,
): number | null {
  const effective = effectiveActivityDate(lastLoginAt, accountCreatedAt);
  if (!effective) return null;
  const ms = Date.now() - effective.getTime();
  return Math.floor(ms / (1000 * 60 * 60 * 24));
}

export function lastActiveLabel(
  lastLoginAt: string | null,
  accountCreatedAt: string | null = null,
): string {
  const days = daysSince(lastLoginAt, accountCreatedAt);
  if (days === null) return "Never logged in";
  const suffix = lastLoginAt ? "" : " (never logged in)";
  if (days === 0) return `Today${suffix}`;
  if (days === 1) return `1 day ago${suffix}`;
  return `${days} days ago${suffix}`;
}
