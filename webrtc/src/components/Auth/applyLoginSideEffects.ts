/**
 * The one place a successful login writes its state.
 *
 * Each of the five login pages had its own copy of this, and they had quietly diverged — the
 * client page never called `setNpub`, so `useTokenState.npub` was null for the whole session for
 * clients only. Declaring the per-role differences in `LOGIN_POLICIES` and running one shared
 * effect makes that class of drift impossible.
 */

import { useAffidavitState, useTokenState } from "../States/AuthStates";
import { useTabPermissionState } from "../States/TabPermissionStates";
import { normalizeWireRole, setNamespacedAccountInfo } from "../Utils/AuthContext";
import { LoginSigner } from "../Utils/nostrLogin";
import { LOGIN_POLICIES, LoginRole, UnifiedLoginResponse } from "./loginPolicy";

/** Roles whose dashboard is gated by the `persona_tab_permissions` matrix. */
const HOST_ROLES: LoginRole[] = ["super_admin", "paralegal"];

export function applyLoginSideEffects(
  resp: UnifiedLoginResponse,
  // Only what gets stored, so the MoreInLaw - Offline bridge can run the same
  // effects as every login page. `vd-bridge`: the MoreInLaw app keeps the key, so a session
  // signed in that way holds no nsec and cannot sign anything here.
  signer: Pick<LoginSigner, "pubkeyHex" | "nsec"> & {
    signerType: LoginSigner["signerType"] | "vd-bridge";
  }
): LoginRole {
  const role = normalizeWireRole(resp.role) as LoginRole;
  const policy = LOGIN_POLICIES[role];
  const { setAccessToken, setNpub, setAuthContext } = useTokenState.getState();

  // A staff `pending_approval` carries no token by design; everything else does.
  if (resp.token) {
    setAccessToken(resp.token);
  }
  setNpub(resp.npub);
  setAuthContext(policy.context);

  setNamespacedAccountInfo(policy.context, {
    pubkey: signer.pubkeyHex,
    signerType: signer.signerType,
    // Only an nsec signer has a key to persist. An extension signer deliberately stores none,
    // which is also why extension sessions can't silently re-auth — don't "fix" that by
    // inventing a value here.
    ...(signer.nsec ? { nsec: signer.nsec } : {}),
    ...(policy.accountInfoExtras?.(resp) ?? {}),
  });

  if (policy.seedAffidavitNpub) {
    useAffidavitState.getState().setFormData("npub", resp.npub);
  }

  // Drop any tab matrix cached for a previous session in this tab, so the dashboard fetches a
  // fresh one instead of rendering against stale permissions.
  if (HOST_ROLES.includes(role)) {
    useTabPermissionState.getState().invalidate();
  }

  return role;
}
