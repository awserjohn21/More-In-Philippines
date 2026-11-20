// The shared pieces of the Bitcoin payment screens: QR code, amount and copy fields.
// When one fails the client sees no code to scan or can't copy the address. This runs when
// the user reaches the screen that shows where to send their payment.
import type { ReactNode } from "react";
import { Box, Typography, IconButton, Button, ButtonBase, InputBase } from "@mui/material";
import { alpha } from "@mui/material/styles";
import type { Theme } from "@mui/material/styles";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import BoltIcon from "@mui/icons-material/Bolt";
import CurrencyBitcoinIcon from "@mui/icons-material/CurrencyBitcoin";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import ScheduleIcon from "@mui/icons-material/Schedule";
import { QR_INK, QR_PAPER } from "./paymentQrStyle";

export type PayWay = "lightning" | "onchain";

const MONO = '"DM Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
const fieldLine = (t: Theme) => alpha(t.palette.text.primary, t.palette.mode === "dark" ? 0.35 : 0.5);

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

/** Desktop: QR beside the details. Compact (a phone): the amount, then the QR and the details in
 * one column, with `footer` pinned below. */
export function PayLayout({ qrSvg, qrCaption, lead, children, footer, footerBg, compact = false }: {
  qrSvg: string; qrCaption: string; lead: ReactNode; children: ReactNode;
  footer?: ReactNode; footerBg?: string; compact?: boolean;
}) {
  if (compact) {
    return (
      <>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 2.5 }}>
          <Box sx={{ display: "flex", flexDirection: "column", gap: 2.25 }}>{lead}</Box>
          <QrBlock qrSvg={qrSvg} qrCaption={qrCaption} width={232} />
          <Box sx={{ display: "flex", flexDirection: "column", gap: 2.25 }}>{children}</Box>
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
/** The warning tone shows a clock, since its notices are deadlines; `info` swaps in the info icon
 * for a warning that isn't about time. */
export function Notice({ tone, info = tone === "info", children }: { tone: "info" | "warning"; info?: boolean; children: ReactNode }) {
  const Icon = info ? InfoOutlinedIcon : ScheduleIcon;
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

export const monoSx = { fontFamily: MONO } as const;
