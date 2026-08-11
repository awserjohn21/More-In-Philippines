import {
  LOGIN_POLICIES,
  LoginRole,
  ROLE_HOME,
  UnifiedLoginResponse,
  sanitizeRedirect,
} from "../../components/Auth/loginPolicy";

function response(overrides: Partial<UnifiedLoginResponse>): UnifiedLoginResponse {
  return {
    status: "ok",
    role: "client",
    message: null,
    npub: "npub1abc",
    token: "tok",
    approval_status: "approved",
    is_head_tech_admin: false,
    rejection_feedback: null,
    ...overrides,
  };
}

describe("sanitizeRedirect", () => {
  it("accepts ordinary relative paths", () => {
    expect(sanitizeRedirect("/home")).toBe("/home");
    expect(sanitizeRedirect("/session/abc123")).toBe("/session/abc123");
  });

  it("rejects null and empty input", () => {
    expect(sanitizeRedirect(null)).toBeNull();
    expect(sanitizeRedirect("")).toBeNull();
  });

  it("rejects absolute URLs", () => {
    expect(sanitizeRedirect("https://evil.com")).toBeNull();
    expect(sanitizeRedirect("http://evil.com/home")).toBeNull();
  });

  it("rejects protocol-relative URLs (the open-redirect case)", () => {
    expect(sanitizeRedirect("//evil.com")).toBeNull();
  });

  it("rejects the backslash variant some browsers normalize the same way", () => {
    expect(sanitizeRedirect("/\\evil.com")).toBeNull();
  });
});

describe("LOGIN_POLICIES — staff roles (super_admin, tech_admin, paralegal)", () => {
  const staffRoles: LoginRole[] = ["super_admin", "tech_admin", "paralegal"];

  it.each(staffRoles)("%s + ok -> navigates to its ROLE_HOME", (role) => {
    const outcome = LOGIN_POLICIES[role].resolve(response({ role, status: "ok" }), {
      npub: "npub1abc",
      redirect: null,
    });
    expect(outcome).toEqual({
      kind: "navigate",
      to: ROLE_HOME[role],
      alert: { message: "Login successful", variant: "success" },
    });
  });

  it.each(staffRoles)("%s + pending_approval -> a pending panel, no navigation", (role) => {
    const outcome = LOGIN_POLICIES[role].resolve(
      response({ role, status: "pending_approval", message: "Your account is pending approval." }),
      { npub: "npub1abc", redirect: null }
    );
    expect(outcome).toEqual({
      kind: "panel",
      panel: "pending",
      message: "Your account is pending approval.",
    });
  });

  it.each(staffRoles)("%s + rejected -> a rejected panel, no navigation", (role) => {
    const outcome = LOGIN_POLICIES[role].resolve(
      response({ role, status: "rejected", message: "Account rejected" }),
      { npub: "npub1abc", redirect: null }
    );
    expect(outcome).toEqual({ kind: "panel", panel: "rejected", message: "Account rejected" });
  });

  it("tech_admin persists is_head_tech_admin into accountInfoExtras", () => {
    const extras = LOGIN_POLICIES.tech_admin.accountInfoExtras?.(
      response({ role: "tech_admin", is_head_tech_admin: true })
    );
    expect(extras).toEqual({ isHeadTechAdmin: true });
  });

  it("super_admin and paralegal declare no accountInfoExtras", () => {
    expect(LOGIN_POLICIES.super_admin.accountInfoExtras).toBeUndefined();
    expect(LOGIN_POLICIES.paralegal.accountInfoExtras).toBeUndefined();
  });
});

describe("LOGIN_POLICIES.lawyer", () => {
  it("needs_verification -> /admin/signup with the npub encoded", () => {
    const outcome = LOGIN_POLICIES.lawyer.resolve(
      response({ role: "lawyer", status: "needs_verification", npub: "npub1 weird" }),
      { npub: "npub1 weird", redirect: null }
    );
    expect(outcome).toEqual({
      kind: "navigate",
      to: `/admin/signup?npub=${encodeURIComponent("npub1 weird")}`,
    });
  });

  it("pending_approval -> navigates to /profile with a warning, not a panel", () => {
    const outcome = LOGIN_POLICIES.lawyer.resolve(
      response({
        role: "lawyer",
        status: "pending_approval",
        message: "Your account is pending Super Admin approval",
      }),
      { npub: "npub1abc", redirect: null }
    );
    expect(outcome).toEqual({
      kind: "navigate",
      to: "/profile",
      alert: {
        message: "Your account is pending Super Admin approval",
        variant: "warning",
      },
    });
  });

  it("rejected -> navigates to /profile and interpolates the feedback string", () => {
    const outcome = LOGIN_POLICIES.lawyer.resolve(
      response({ role: "lawyer", status: "rejected", rejection_feedback: "Missing bar number" }),
      { npub: "npub1abc", redirect: null }
    );
    expect(outcome).toEqual({
      kind: "navigate",
      to: "/profile",
      alert: {
        message: "Your application was rejected. Reason: Missing bar number",
        variant: "danger",
      },
    });
  });

  it("rejected without feedback omits the 'Reason:' clause", () => {
    const outcome = LOGIN_POLICIES.lawyer.resolve(
      response({ role: "lawyer", status: "rejected", rejection_feedback: null }),
      { npub: "npub1abc", redirect: null }
    );
    expect((outcome as { alert: { message: string } }).alert.message).toBe(
      "Your application was rejected."
    );
  });

  it("ok -> navigates to /admin/dashboard", () => {
    const outcome = LOGIN_POLICIES.lawyer.resolve(response({ role: "lawyer", status: "ok" }), {
      npub: "npub1abc",
      redirect: null,
    });
    expect(outcome).toEqual({
      kind: "navigate",
      to: "/admin/dashboard",
      alert: { message: "Login successful", variant: "success" },
    });
  });

  it("seeds the affidavit npub, unlike every other role", () => {
    expect(LOGIN_POLICIES.lawyer.seedAffidavitNpub).toBe(true);
    expect(LOGIN_POLICIES.client.seedAffidavitNpub).toBeUndefined();
    expect(LOGIN_POLICIES.super_admin.seedAffidavitNpub).toBeUndefined();
  });
});

describe("LOGIN_POLICIES.client", () => {
  it("navigates to a sanitized redirect when one is present", () => {
    const outcome = LOGIN_POLICIES.client.resolve(response({ role: "client" }), {
      npub: "npub1abc",
      redirect: "/session/xyz",
    });
    expect(outcome).toEqual({
      kind: "navigate",
      to: "/session/xyz",
      alert: { message: "Login successful", variant: "success" },
    });
  });

  it("falls back to ROLE_HOME.client when there is no redirect", () => {
    const outcome = LOGIN_POLICIES.client.resolve(response({ role: "client" }), {
      npub: "npub1abc",
      redirect: null,
    });
    expect((outcome as { to: string }).to).toBe(ROLE_HOME.client);
  });
});

describe("ROLE_HOME", () => {
  it("routes every Host persona to /superadmin, not a hardcoded tab", () => {
    expect(ROLE_HOME.super_admin).toBe("/superadmin");
    expect(ROLE_HOME.tech_admin).toBe("/superadmin");
    expect(ROLE_HOME.paralegal).toBe("/superadmin");
  });

  it("routes lawyer and client to their dashboards", () => {
    expect(ROLE_HOME.lawyer).toBe("/admin/dashboard");
    expect(ROLE_HOME.client).toBe("/home");
  });
});