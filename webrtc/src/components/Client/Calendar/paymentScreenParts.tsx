// The shared pieces of the Bitcoin payment screens: QR code, amount, copy fields and progress steps.
// When one fails the client sees no code to scan or can't copy the address. This runs when
// the user reaches the screen that shows where to send their payment.
import type { ReactNode } from "react";
import { Box, Typography, IconButton, Button, ButtonBase, InputBase } from "@mui/material";
import { alpha, keyframes } from "@mui/material/styles";
import type { Theme } from "@mui/material/styles";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import BoltIcon from "@mui/icons-material/Bolt";
import CurrencyBitcoinIcon from "@mui/icons-material/CurrencyBitcoin";
import CheckIcon from "@mui/icons-material/Check";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import ScheduleIcon from "@mui/icons-material/Schedule";
import { QR_INK, QR_PAPER } from "./paymentQrStyle";

export type StepState = "done" | "current" | "todo";
export type PayWay = "lightning" | "onchain";

const MONO = '"DM Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
const fieldLine = (t: Theme) => alpha(t.palette.text.primary, t.palette.mode === "dark" ? 0.35 : 0.5);
const faintLine = (t: Theme) => alpha(t.palette.text.primary, 0.16);

export const copyText = (text: string) => { void navigator.clipboard?.writeText(text); };

export const fieldLabelSx = { fontSize: 13, fontWeight: 600, color: "text.secondary", display: "block" } as const;

/** The date and time a payment must arrive by, short enough for a status line. */
export function formatDeadline(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function QrBlock({ qrSvg, qrCaption, width }: { qrSvg: string; qrCaption: string; width: number | object }) {
  return (
    <Box sx={{ flex: "none", alignSelf: { xs: "center", md: "flex-start" }, display: "flex", flexDirection: "column", alignItems: "center", gap: 1.25 }}>
      {/* White in both themes, and the code recoloured to match: many wallet cameras
          can't read a light-on-dark code. */}
      <Box sx={{ p: 0.5, borderRadius: 1, bgcolor: QR_PAPER, border: 1, borderColor: "divider" }}>
        <Box
          sx={{
            lineHeight: 0, width,
            "& svg": { display: "block", width: "100%", height: "auto" },
            "& svg rect": { fill: QR_PAPER },
            "& svg path": { fill: QR_INK },
          }}
          dangerouslySetInnerHTML={{ __html: qrSvg }}
        />
      </Box>
      <Typography variant="body2" color="text.secondary">{qrCaption}</Typography>
    </Box>
  );
}

/** Sticks to the bottom of the scrolling screen so the one action that moves the client on is
 * always in reach. `bg` must match the surface behind it, or the content shows through. */
export function PinnedFooter({ children, bg = "background.paper" }: { children: ReactNode; bg?: string }) {
  return (
    <Box sx={{ position: "sticky", bottom: 0, mt: 2, pt: 1.5, pb: 2, bgcolor: bg, borderTop: 1, borderColor: "divider", display: "flex", alignItems: "center", gap: 1.5 }}>
      {children}
    </Box>
  );
}

/** Desktop: QR beside the details, with the progress steps underneath. Compact (a phone): the
 * amount, then the QR, the details and the steps in one column, with `footer` pinned below. */
export function PayLayout({ qrSvg, qrCaption, lead, children, steps, footer, footerBg, compact = false }: {
  qrSvg: string; qrCaption: string; lead: ReactNode; children: ReactNode; steps: ReactNode;
  footer?: ReactNode; footerBg?: string; compact?: boolean;
}) {
  if (compact) {
    return (
      <>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 2.5 }}>
          <Box sx={{ display: "flex", flexDirection: "column", gap: 2.25 }}>{lead}</Box>
          <QrBlock qrSvg={qrSvg} qrCaption={qrCaption} width={232} />
          <Box sx={{ display: "flex", flexDirection: "column", gap: 2.25 }}>{children}</Box>
          {steps}
        </Box>
        {footer && <PinnedFooter bg={footerBg}>{footer}</PinnedFooter>}
      </>
    );
  }
  return (
    <>
      <Box sx={{ display: "flex", flexDirection: { xs: "column", md: "row" }, gap: { xs: 2.5, md: 4 }, alignItems: { md: "flex-start" } }}>
        <QrBlock qrSvg={qrSvg} qrCaption={qrCaption} width={{ xs: 240, md: 288 }} />
        <Box sx={{ flex: "1 1 auto", minWidth: 0, display: "flex", flexDirection: "column", gap: 2.25 }}>
          {lead}
          {children}
        </Box>
      </Box>
      <Box sx={{ borderTop: 1, borderColor: "divider" }} />
      {steps}
    </>
  );
}

export function AmountBlock({ label, sats, sub }: { label: string; sats: number; sub: ReactNode }) {
  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
      <Typography component="span" sx={fieldLabelSx}>{label}</Typography>
      <Typography component="p" variant="h3" sx={{ m: 0, fontSize: 40, lineHeight: 1.05 }}>
        {sats.toLocaleString()} sats
      </Typography>
      {sub}
    </Box>
  );
}

/** A read-only value with a copy button. `wrap` lets a short value (an address) break over
 * lines on a narrow screen; a long invoice stays on one scrolling line. */
export function CopyField({ label, value, copyLabel, wrap = false }: {
  label: string; value: string; copyLabel: string; wrap?: boolean;
}) {
  const id = `copy-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 0.75 }}>
      <Typography component="label" htmlFor={id} sx={fieldLabelSx}>{label}</Typography>
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, border: 1, borderColor: fieldLine, borderRadius: 1, p: "2px", pl: 1.5 }}>
        <InputBase
          id={id} readOnly value={value} multiline={wrap}
          sx={{ flex: "1 1 auto", minWidth: 0, fontFamily: MONO, fontSize: 13, lineHeight: 1.5, "& textarea": { wordBreak: "break-all" } }}
        />
        <IconButton aria-label={copyLabel} color="primary" sx={{ flex: "none", width: 44, height: 44, borderRadius: 1 }} onClick={() => copyText(value)}>
          <ContentCopyIcon sx={{ fontSize: 18 }} />
        </IconButton>
      </Box>
    </Box>
  );
}

export function OpenInWalletButton({ href, fullWidth = false }: { href: string; fullWidth?: boolean }) {
  return (
    <Button component="a" href={href} variant="contained" fullWidth={fullWidth} startIcon={<OpenInNewIcon sx={{ fontSize: 18 }} />} sx={{ minHeight: 48 }}>
      Open in wallet
    </Button>
  );
}

export function MethodTabs({ value, onChange }: { value: PayWay; onChange: (v: PayWay) => void }) {
  const tab = (way: PayWay, label: string, icon: ReactNode) => {
    const on = value === way;
    return (
      <ButtonBase
        aria-pressed={on}
        onClick={() => onChange(way)}
        sx={{
          flex: "1 1 0", minHeight: 44, gap: 1, borderRadius: "6px", fontSize: 14, fontWeight: 600, fontFamily: "inherit",
          color: on ? "text.primary" : "text.secondary",
          bgcolor: on ? "background.paper" : "transparent",
          boxShadow: on ? "0 1px 3px rgba(0,0,0,.12)" : "none",
        }}
      >
        {icon}{label}
      </ButtonBase>
    );
  };
  return (
    <Box role="group" aria-label="Payment method" sx={{ display: "flex", gap: 0.5, p: 0.5, borderRadius: "8px", bgcolor: "action.hover" }}>
      {tab("lightning", "Lightning", <BoltIcon aria-hidden sx={{ fontSize: 16 }} />)}
      {tab("onchain", "On-chain", <CurrencyBitcoinIcon aria-hidden sx={{ fontSize: 16 }} />)}
    </Box>
  );
}

/** A tinted line of guidance: `info` for what to do, `warning` for a deadline. */
export function Notice({ tone, children }: { tone: "info" | "warning"; children: ReactNode }) {
  const Icon = tone === "info" ? InfoOutlinedIcon : ScheduleIcon;
  return (
    <Box
      role={tone === "info" ? "note" : "status"}
      sx={{
        display: "flex", alignItems: "flex-start", gap: 1.5, px: 2, py: 1.25, borderRadius: 1,
        bgcolor: `${tone}.light`,
        // The dark shade is unreadable on the dark theme's tint; body ink reads on both.
        color: (t) => (t.palette.mode === "dark" ? t.palette.text.primary : t.palette[tone].dark),
      }}
    >
      <Icon aria-hidden sx={{ flex: "none", fontSize: 20, mt: "1px", color: `${tone}.main` }} />
      <Typography variant="body2" component="span" sx={{ lineHeight: 1.55, color: "inherit" }}>{children}</Typography>
    </Box>
  );
}

const livePulse = (colour: string) => keyframes`
  0% { box-shadow: 0 0 0 0 ${colour}; }
  70% { box-shadow: 0 0 0 10px rgba(0,0,0,0); }
  100% { box-shadow: 0 0 0 0 rgba(0,0,0,0); }
`;

function StepMarker({ state }: { state: StepState }) {
  const base = { flex: "none", width: 20, height: 20, boxSizing: "border-box", borderRadius: 999, display: "inline-flex", alignItems: "center", justifyContent: "center" } as const;
  if (state === "done") {
    return (
      <Box component="span" sx={{ ...base, bgcolor: "success.main", color: "success.contrastText" }}>
        <CheckIcon aria-hidden sx={{ fontSize: 14 }} />
      </Box>
    );
  }
  if (state === "todo") return <Box component="span" sx={{ ...base, border: 2, borderColor: "text.secondary" }} />;
  return (
    <Box
      component="span"
      sx={(t) => {
        const pulse = alpha(t.palette.primary.main, 0.35);
        return {
          ...base, border: 2, borderColor: "primary.main",
          animation: `${livePulse(pulse)} 1.8s ease-out infinite`,
          "@media (prefers-reduced-motion: reduce)": { animation: "none", boxShadow: `0 0 0 4px ${pulse}` },
        };
      }}
    >
      <Box component="span" sx={{ width: 8, height: 8, borderRadius: 999, bgcolor: "primary.main" }} />
    </Box>
  );
}

/** Where the payment is on its way to confirmed. Centred side by side from sm up, with a
 * line joining the markers; a plain left-aligned list below that. `compact` keeps them side by
 * side on a phone too, left-aligned, each marker with its line running on to the next. */
export function PaymentSteps({ steps, compact = false }: { steps: { label: string; note?: string; state: StepState }[]; compact?: boolean }) {
  const line = (shown: boolean, done: boolean) => (
    <Box component="span" sx={{ display: compact ? "block" : { xs: "none", sm: "block" }, flex: "1 1 0", height: 2, bgcolor: !shown ? "transparent" : done ? "success.main" : faintLine }} />
  );
  return (
    <Box component="ol" aria-label="Payment progress" sx={compact
      ? { listStyle: "none", m: 0, p: 0, pt: 0.5, display: "flex", textAlign: "left" }
      : { listStyle: "none", m: 0, p: 0, display: "flex", flexDirection: { xs: "column", sm: "row" }, gap: { xs: 2, sm: 0 }, textAlign: { xs: "left", sm: "center" } }}>
      {steps.map((step, i) => {
        const next = steps[i + 1];
        return (
          <Box component="li" key={step.label} aria-current={step.state === "current" ? "step" : undefined}
            sx={{ flex: "1 1 0", minWidth: 0, display: "flex", flexDirection: "column", gap: 0.75 }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, height: 20 }}>
              {!compact && line(i > 0, step.state === "done")}
              <StepMarker state={step.state} />
              {line(Boolean(next), next?.state === "done")}
            </Box>
            <Typography variant="body2" sx={{ fontWeight: 600, px: compact ? 0 : { sm: 1 }, pr: compact ? 1 : undefined, color: step.state === "todo" ? "text.secondary" : "text.primary" }}>{step.label}</Typography>
            {step.note && <Typography variant="body2" color="text.secondary" sx={{ px: compact ? 0 : { sm: 1 }, pr: compact ? 1 : undefined, fontSize: compact ? 13 : undefined, lineHeight: compact ? 1.4 : undefined, whiteSpace: compact ? "pre-line" : undefined }}>{step.note}</Typography>}
          </Box>
        );
      })}
    </Box>
  );
}

export const monoSx = { fontFamily: MONO } as const;
