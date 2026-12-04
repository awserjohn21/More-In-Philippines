// The page the MoreInLaw app opens to sign someone in here: confirm the account, then on. Opened
// from the app it sits under the organization's name and logo, like every other app page.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Box, Button, Typography } from "@mui/material";
import SmartphoneOutlinedIcon from "@mui/icons-material/SmartphoneOutlined";
import LanguageOutlinedIcon from "@mui/icons-material/LanguageOutlined";
import VpnKeyOutlinedIcon from "@mui/icons-material/VpnKeyOutlined";
import WarningAmberRoundedIcon from "@mui/icons-material/WarningAmberRounded";
import ArrowForwardRoundedIcon from "@mui/icons-material/ArrowForwardRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import PriorityHighRoundedIcon from "@mui/icons-material/PriorityHighRounded";
import { nip19 } from "nostr-tools";
import EmbedOrgHeader from "../Routes/EmbedOrgHeader";
import {
  bridgeErrorReply,
  completeBridgeLogin,
  holdsAccount,
  requestFreshLogin,
  type BridgeRequest,
} from "./milBridge";
import { LOGIN_POLICIES, ROLE_HOME, sanitizeRedirect, type LoginRole, type UnifiedLoginResponse } from "./loginPolicy";
import {
  getAccountInfoKey,
  getActiveAuthContext,
  normalizeWireRole,
  type AuthContextRole,
} from "../Utils/AuthContext";
import { useBridgeRequestState } from "../States/BridgeRequestState";
import { toAppPath } from "../Routes/embedRoutes";
import { BRIDGE_PATH } from "./MilBridgeNavigator";

const ROLES: AuthContextRole[] = ["client", "lawyer", "paralegal", "super_admin"];

// How long a framed page waits for the app's sign-in before saying nothing came.
const WAIT_FOR_APP_MS = 6000;

// shortcut: fixed MoreInLaw colours, so a Host's branding does not reach this page; read the
// brand tokens as AuthPageShell does if a Host ever embeds the app.
const DARK = {
  page: "#12181B", band: "#12181B", disc: "#1B2328", discLine: "rgba(241,233,210,0.28)",
  ink: "#F2ECE4", soft: "#A9B7BC", gold: "#C9A24A", onGold: "#12181B", eyebrow: "#C9A24A",
  primary: "#F1E9D2", onPrimary: "#102D37", link: "#F1E9D2", rule: "rgba(255,255,255,0.08)",
  warnBg: "rgba(214,166,74,0.16)", warn: "#D6A64A", error: "#D66B4F", onError: "#1A0C08",
  amber: "#D6A64A", onAmber: "#1A1400", idle: "rgba(169,183,188,0.35)",
};
const LIGHT: typeof DARK = {
  page: "#F7EDE4", band: "#EFE2D5", disc: "#FFFFFF", discLine: "rgba(16,45,55,0.18)",
  ink: "#102D37", soft: "#55707A", gold: "#A9752A", onGold: "#FFFFFF", eyebrow: "#8C5C46",
  primary: "#8C5C46", onPrimary: "#FFFFFF", link: "#8C5C46", rule: "rgba(16,45,55,0.1)",
  warnBg: "rgba(181,135,43,0.14)", warn: "#8A6620", error: "#B0472F", onError: "#FFFFFF",
  amber: "#B5872B", onAmber: "#FFFFFF", idle: "rgba(16,45,55,0.3)",
};
type Colors = typeof DARK;

type Phase = "waiting" | "confirm" | "signing" | "noAccount" | "failed" | "nothing";
type Link = "waiting" | "signing" | "error" | "warn" | "none";

const SERIF = '"Cormorant Garamond", Georgia, serif';
const MONO = '"DM Mono", ui-monospace, monospace';

const shortNpub = (npub: string) => `${npub.slice(0, 12)}…${npub.slice(-6)}`;

/** npubs of accounts this browser already holds, other than `pubkeyHex`. */
function otherAccountsHere(pubkeyHex: string): string[] {
  const found = new Set<string>();
  for (const role of ROLES) {
    try {
      const info = JSON.parse(localStorage.getItem(getAccountInfoKey(role)) ?? "null");
      const pk = info?.pubkey;
      if (typeof pk === "string" && pk && pk !== pubkeyHex) found.add(nip19.npubEncode(pk));
    } catch {
      /* unreadable entry: nothing to compare against */
    }
  }
  return [...found];
}

/** Where a successful sign-in goes: the page asked for when the account may open it, else home. */
function landingAfter(resp: UnifiedLoginResponse, then: string | null): string {
  const role = normalizeWireRole(resp.role) as LoginRole;
  if (resp.status === "ok" && then) return then;
  const outcome = LOGIN_POLICIES[role]?.resolve(resp, { npub: resp.npub, redirect: null });
  if (outcome?.kind === "navigate") return outcome.to;
  return ROLE_HOME[role] ?? "/login";
}

export default function BridgePage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const request = useBridgeRequestState((s) => s.request);
  const setRequest = useBridgeRequestState((s) => s.setRequest);
  const framed = window.self !== window.top;
  const [phase, setPhase] = useState<Phase>(request || framed ? "waiting" : "nothing");
  // A retry arrives as a new request for the key already confirmed; asking again would be noise.
  const confirmedKey = useRef<string | null>(null);
  // StrictMode runs effects twice, and a second sign-in would spend the single-use challenge.
  const started = useRef<BridgeRequest | null>(null);

  // "/" is the landing an older app build loads; it has no page of its own to return to.
  const asked = sanitizeRedirect(params.get("then"));
  const then = asked && asked !== "/" ? asked : null;

  const signIn = async (req: BridgeRequest) => {
    confirmedKey.current = req.payload.event.pubkey;
    setPhase("signing");
    try {
      const resp = await completeBridgeLogin(req.payload);
      req.reply?.(resp.status);
      setRequest(null);
      navigate(landingAfter(resp, then), { replace: true });
    } catch (err) {
      const { detail, code } = bridgeErrorReply(err);
      req.reply?.("error", detail, code);
      setPhase(code === "USER_NOT_FOUND" ? "noAccount" : "failed");
    }
  };

  useEffect(() => {
    if (!request || started.current === request) return;
    started.current = request;
    const key = request.payload.event.pubkey;
    /* Framed sign-ins from the MoreInLaw app already happened when the user picked the
       organization there; sign in directly so the iframe stays on the app's active account
       without an extra prompt. External system-browser links (`via === "link"`) still confirm
       unless this browser already holds the account. */
    if (request.via === "app" || holdsAccount(key) || confirmedKey.current === key) {
      void signIn(request);
      return;
    }
    // First, so the app lifts its "signing you in" cover, which would hide the question.
    request.reply?.("confirm");
    setPhase("confirm");
    // `signIn` reads only refs and stable setters; listing it would re-run this every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  // A slow challenge on the app's side can miss this page; it is asked once more before giving up.
  const askedAgain = useRef(false);
  const [waitRound, setWaitRound] = useState(0);
  useEffect(() => {
    if (phase !== "waiting" || request) return;
    const timer = setTimeout(() => {
      if (framed && !askedAgain.current && requestFreshLogin(false)) {
        askedAgain.current = true;
        setWaitRound((n) => n + 1);
        return;
      }
      setPhase("nothing");
    }, WAIT_FOR_APP_MS);
    return () => clearTimeout(timer);
  }, [phase, request, framed, waitRound]);

  // Already signed in here: open what was asked for, inside the app when framed. ROLE_HOME alone
  // sent the app's menu items to the website's dashboard.
  useEffect(() => {
    if (phase !== "nothing") return;
    const role = getActiveAuthContext();
    if (!role) return;
    const target = then ?? ROLE_HOME[role];
    navigate(framed ? toAppPath(BRIDGE_PATH, target) : target, { replace: true });
  }, [phase, navigate, then, framed]);

  const c = request?.via === "app" || (!request && framed) ? DARK : LIGHT;
  const fromApp = request?.via === "app";
  // Only an app build that sends `appRole` answers a retry request.
  const canAskApp = fromApp && request?.payload.appRole !== undefined;
  const npub = request ? nip19.npubEncode(request.payload.event.pubkey) : null;

  const logIn = () => navigate("/login", { replace: true });
  const cancel = () => {
    request?.reply?.("cancelled");
    setRequest(null);
    logIn();
  };
  const retry = (registerIfNew: boolean) => {
    setPhase("signing");
    if (!requestFreshLogin(registerIfNew)) setPhase("failed");
  };

  const linkFor: Record<Phase, Link> = {
    waiting: "signing", confirm: "waiting", signing: "signing",
    noAccount: "error", failed: "warn", nothing: "none",
  };

  let body: ReactNode;
  let actions: ReactNode;

  if (phase === "confirm" && request && npub) {
    const others = otherAccountsHere(request.payload.event.pubkey);
    body = (
      <>
        <Heading c={c}>Sign in from the MoreInLaw app?</Heading>
        <Text>
          {fromApp
            ? "The MoreInLaw app is signing you in to MoreInLaw with the account:"
            : "This link signs this browser in to MoreInLaw with the account:"}
        </Text>
        <Account c={c} npub={npub} />
        {others.length > 0 && (
          <Warning c={c}>
            This browser already holds a different account (
            <Box component="span" sx={{ fontFamily: MONO }}>{others.map(shortNpub).join(", ")}</Box>).
            Continuing switches to the one above.
          </Warning>
        )}
        {fromApp ? (
          <Text>
            Continue if this is your account. Cancel keeps MoreInLaw signed out, and you can log in there
            yourself.
          </Text>
        ) : (
          <Warning c={c}>
            Continue only if you just tapped Open in browser in your own MoreInLaw app. If someone sent you
            this link, tap Cancel: it may sign you in to their account, and anything you upload would go to
            them.
          </Warning>
        )}
      </>
    );
    actions = (
      <>
        <Quiet c={c} onClick={cancel}>Cancel</Quiet>
        <Primary c={c} onClick={() => void signIn(request)} endIcon={<ArrowForwardRoundedIcon />}>
          Continue
        </Primary>
      </>
    );
  } else if (phase === "noAccount" && npub) {
    const lawyer = request?.payload.appRole === "lawyer";
    body = (
      <>
        <Heading c={c}>No MoreInLaw account uses this key</Heading>
        <Account c={c} npub={npub} />
        <Text>
          {lawyer
            ? "Your lawyer account isn’t on this site yet. Finish verification in the MoreInLaw app."
            : canAskApp
              ? "Sign up to make an account with this key, or log in yourself with a different one."
              : "Log in yourself with a different key."}
        </Text>
      </>
    );
    actions =
      canAskApp && !lawyer ? (
        <>
          <Quiet c={c} onClick={logIn}>Log in yourself</Quiet>
          <Primary c={c} onClick={() => retry(true)}>Sign up</Primary>
        </>
      ) : (
        <Primary c={c} onClick={logIn}>Log in</Primary>
      );
  } else if (phase === "failed") {
    body = (
      <>
        <Heading c={c}>MoreInLaw couldn’t sign you in</Heading>
        {npub && <Account c={c} npub={npub} />}
        <Text>
          {canAskApp
            ? "Check your connection, then try again. Or log in yourself with your key."
            : "Log in yourself with your key."}
        </Text>
      </>
    );
    actions = canAskApp ? (
      <>
        <Quiet c={c} onClick={logIn}>Log in yourself</Quiet>
        <Primary c={c} onClick={() => retry(false)}>Try again</Primary>
      </>
    ) : (
      <Primary c={c} onClick={logIn}>Log in</Primary>
    );
  } else if (phase === "nothing") {
    body = (
      <>
        <Heading c={c}>Open this page from the MoreInLaw app</Heading>
        <Text>The app signs you in here with the account on your phone. Or log in yourself with your key.</Text>
      </>
    );
    actions = <Primary c={c} onClick={logIn}>Log in</Primary>;
  } else {
    body = (
      <>
        <Heading c={c}>Signing you in…</Heading>
        {npub && <Account c={c} npub={npub} />}
      </>
    );
    actions = (
      <Box role="status" sx={{ minHeight: 48, flexGrow: 1, display: "flex", gap: 1.5, alignItems: "center", justifyContent: "center", fontSize: 16 }}>
        <Box
          aria-hidden
          sx={{
            width: 22, height: 22, borderRadius: "50%", border: `3px solid ${c.idle}`, borderTopColor: c.primary,
            animation: "bridge-spin 0.9s linear infinite",
            "@keyframes bridge-spin": { to: { transform: "rotate(360deg)" } },
            "@media (prefers-reduced-motion: reduce)": { animation: "none" },
          }}
        />
        Checking with MoreInLaw
      </Box>
    );
  }

  return (
    <Box component="main" sx={{ minHeight: "100vh", bgcolor: c.page, color: c.ink, fontFamily: '"Libre Franklin", system-ui, sans-serif' }}>
      {/* The app's colours mean the app opened it, so it gets the header every app page has. */}
      {c === DARK && <EmbedOrgHeader />}
      <Band c={c} link={linkFor[phase]} />
      <Box sx={{ maxWidth: 560, mx: "auto" }}>
        <Box sx={{ px: 3, pt: 2.25, display: "flex", flexDirection: "column", gap: 1.5 }}>{body}</Box>
        <Box sx={{ px: 3, py: 2, display: "flex", gap: 1 }}>{actions}</Box>
      </Box>
    </Box>
  );
}

function Band({ c, link }: { c: Colors; link: Link }) {
  const line = (color: string, style: "dashed" | "solid" | "dotted") => (
    <Box sx={{ flexGrow: 1, borderTop: `2px ${style} ${color}`, mx: 0.75 }} />
  );
  const end = (icon: ReactNode, dashed = false) => (
    <Box
      sx={{
        width: 44, height: 44, borderRadius: "50%", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
        bgcolor: dashed ? "transparent" : c.disc, border: `1.5px ${dashed ? "dashed" : "solid"} ${c.discLine}`,
        "& svg": { fontSize: 22, color: c.ink },
      }}
    >
      {icon}
    </Box>
  );
  const middle = (bg: string, fg: string, icon: ReactNode, ring = false) => (
    <Box
      sx={{
        width: 34, height: 34, borderRadius: "50%", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
        bgcolor: bg, border: bg === "transparent" ? `1.5px dashed ${c.discLine}` : "none",
        boxShadow: ring ? `0 0 0 6px ${c.gold}38` : "none", "& svg": { fontSize: 18, color: fg },
      }}
    >
      {icon}
    </Box>
  );
  const key = <VpnKeyOutlinedIcon />;
  const parts: Record<Link, [ReactNode, ReactNode, ReactNode]> = {
    waiting: [line(c.gold, "dashed"), middle(c.gold, c.onGold, key), line(c.gold, "dashed")],
    signing: [line(c.gold, "solid"), middle(c.gold, c.onGold, key, true), line(c.gold, "solid")],
    error: [line(c.gold, "dashed"), middle(c.error, c.onError, <CloseRoundedIcon />), line(c.idle, "dashed")],
    warn: [line(c.gold, "dashed"), middle(c.amber, c.onAmber, <PriorityHighRoundedIcon />), line(c.idle, "dashed")],
    none: [line(c.idle, "dotted"), middle("transparent", c.soft, key), line(c.idle, "dotted")],
  };
  return (
    <Box sx={{ bgcolor: c.band, borderBottom: `1px solid ${c.rule}`, px: 3, pt: 1.75, pb: 1.5 }}>
      <Box sx={{ maxWidth: 512, mx: "auto", display: "flex", flexDirection: "column", gap: 1 }}>
        <Typography
          sx={c === DARK
            ? { fontSize: 13, color: c.soft }
            : { fontFamily: MONO, fontWeight: 500, fontSize: 12, letterSpacing: "0.28em", textTransform: "uppercase", color: c.eyebrow }}
        >
          MoreInLaw sign-in
        </Typography>
        <Box sx={{ display: "flex", alignItems: "center" }} aria-hidden>
          {end(<SmartphoneOutlinedIcon />, link === "none")}
          {parts[link]}
          {end(<LanguageOutlinedIcon />)}
        </Box>
        <Box sx={{ display: "flex", justifyContent: "space-between", fontSize: 14, color: c.soft }} aria-hidden>
          <Box sx={{ width: 44, textAlign: "center" }}>Phone</Box>
          <Box sx={{ width: 44, textAlign: "center" }}>Online</Box>
        </Box>
      </Box>
    </Box>
  );
}

function Heading({ c, children }: { c: Colors; children: ReactNode }) {
  return (
    <Typography component="h1" sx={{ m: 0, fontFamily: SERIF, fontWeight: 600, fontSize: 30, lineHeight: 1.1, color: c.ink }}>
      {children}
    </Typography>
  );
}

function Text({ children }: { children: ReactNode }) {
  return <Typography sx={{ m: 0, fontSize: 16, lineHeight: 1.5, color: "inherit" }}>{children}</Typography>;
}

function Account({ c, npub }: { c: Colors; npub: string }) {
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1.75, py: 1.25, borderTop: `1px solid ${c.rule}`, borderBottom: `1px solid ${c.rule}` }}>
      <Box sx={{ width: 40, height: 40, borderRadius: "50%", bgcolor: `${c.gold}29`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, "& svg": { fontSize: 20, color: c.gold } }}>
        <VpnKeyOutlinedIcon />
      </Box>
      <Typography sx={{ fontFamily: MONO, fontWeight: 500, fontSize: 17, color: c.ink }}>{shortNpub(npub)}</Typography>
    </Box>
  );
}

function Warning({ c, children }: { c: Colors; children: ReactNode }) {
  return (
    <Box sx={{ display: "flex", gap: 1.5, alignItems: "flex-start", px: 1.5, py: 1.25, borderRadius: "6px", bgcolor: c.warnBg }}>
      <WarningAmberRoundedIcon sx={{ fontSize: 22, color: c.warn, flexShrink: 0, mt: "1px" }} />
      <Text>{children}</Text>
    </Box>
  );
}

const buttonBase = { height: 48, borderRadius: "6px", textTransform: "none", fontWeight: 600, fontSize: 16, boxShadow: "none" } as const;

function Primary({ c, onClick, endIcon, children }: { c: Colors; onClick: () => void; endIcon?: ReactNode; children: ReactNode }) {
  return (
    <Button
      onClick={onClick}
      endIcon={endIcon}
      disableElevation
      sx={{ ...buttonBase, flexGrow: 1, bgcolor: c.primary, color: c.onPrimary, "&:hover": { bgcolor: c.primary, filter: "brightness(0.95)" } }}
    >
      {children}
    </Button>
  );
}

function Quiet({ c, onClick, children }: { c: Colors; onClick: () => void; children: ReactNode }) {
  return (
    <Button onClick={onClick} sx={{ ...buttonBase, px: 2.5, color: c.link, whiteSpace: "nowrap" }}>
      {children}
    </Button>
  );
}
