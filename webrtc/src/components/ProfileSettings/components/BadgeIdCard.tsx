// The Host's or a paralegal's badge on the Host dashboard, drawn as an ID card: the firm's name and
// logo, the holder's name and role, their public key, and when the badge was issued. It goes wrong
// as a card with a short key instead of a name (no Nostr profile name found), the wrong firm name,
// or a copy button that does not copy. This runs when a Host or paralegal opens My Badge.

import { useEffect, useState } from "react";
import { Avatar, Box, Button, Card, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import MilitaryTechIcon from "@mui/icons-material/MilitaryTech";
import { showAlert } from "../../Utils/AlertContext";
import { convertToHex, fetchMetadata } from "../../Utils/NostrUtilsGlobal";
import { useBrandingState, useProductName } from "../../States/BrandingState";
import { StatusPill } from "../../SuperAdmin/hostChrome";
import BrandGlyph from "../../Misc/BrandGlyph";

const ROLE_LINE: Record<string, string> = {
    host: "Host of this deployment",
    paralegal: "Paralegal on this deployment",
};

function shortKey(npub: string): string {
    return npub.length > 20 ? `${npub.slice(0, 8)}...${npub.slice(-4)}` : npub;
}

const fieldLabelSx = {
    fontSize: "0.6rem", letterSpacing: "0.16em", textTransform: "uppercase", color: "text.secondary",
} as const;

export default function BadgeIdCard({
    badgeType, label, issuedAt, version, npub,
}: { badgeType: string; label: string; issuedAt: string; version: number; npub: string | null }) {
    const productName = useProductName();
    const hasLogo = useBrandingState((s) => !!s.branding.logo_data_url || (s.branding.org_icon_everywhere && !!s.branding.org_icon_data_url));
    const [name, setName] = useState<string | null>(null);
    const [picture, setPicture] = useState<string | null>(null);

    useEffect(() => {
        const hex = npub ? convertToHex(npub) : null;
        if (!hex) return;
        let cancelled = false;
        fetchMetadata(hex)
            .then((meta) => {
                if (cancelled || !meta) return;
                setName(meta.display_name || meta.displayName || meta.name || null);
                setPicture(meta.picture || null);
            })
            .catch(() => { /* No profile is a normal state; the short key stands in. */ });
        return () => { cancelled = true; };
    }, [npub]);

    const holder = name || (npub ? shortKey(npub) : label);

    return (
        <Card
            component="section"
            aria-label={`${label} badge`}
            elevation={0}
            sx={{ border: "1px solid", borderColor: "divider", borderRadius: 3, overflow: "hidden" }}
        >
            <Box
                sx={{
                    display: "flex", alignItems: "center", gap: 1.5, px: 2.5, py: 1.75, color: "#fff",
                    background: (t) =>
                        `linear-gradient(120deg, ${t.palette.brand?.sidebar ?? t.palette.primary.dark}, ${t.palette.primary.main})`,
                }}
            >
                {hasLogo ? (
                    <BrandGlyph size={32} maxWidth={96} surface="dark" />
                ) : (
                    <MilitaryTechIcon aria-hidden />
                )}
                <Typography sx={{ fontWeight: 700, flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{productName}</Typography>
                <Typography sx={{ fontSize: "0.7rem", fontWeight: 700, letterSpacing: "0.14em", color: "#E8B730" }}>
                    ★ {label.toUpperCase()} BADGE
                </Typography>
            </Box>

            <Box sx={{ display: "flex", gap: 2.25, p: { xs: 2, sm: 2.75 }, alignItems: "center", flexWrap: "wrap" }}>
                <Avatar
                    src={picture || undefined}
                    alt=""
                    slotProps={{ img: { referrerPolicy: "no-referrer" } }}
                    sx={{
                        width: 72, height: 72, fontSize: "1.6rem",
                        bgcolor: (t) => alpha(t.palette.primary.main, 0.12), color: "primary.main",
                        border: "3px solid #E8B730",
                    }}
                >
                    {holder.charAt(0).toUpperCase()}
                </Avatar>
                <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.6rem", fontWeight: 600, lineHeight: 1.2, overflowWrap: "anywhere" }}>
                        {holder}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                        {ROLE_LINE[badgeType] ?? label}
                    </Typography>
                    {npub && (
                        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, flexWrap: "wrap" }}>
                            <Typography sx={{ fontFamily: "monospace", fontSize: "0.85rem" }}>{shortKey(npub)}</Typography>
                            <Button
                                size="small"
                                startIcon={<ContentCopyIcon fontSize="small" />}
                                aria-label="Copy public key"
                                onClick={() => {
                                    navigator.clipboard.writeText(npub);
                                    showAlert("Public key copied", "success");
                                }}
                                sx={{ textTransform: "none", minHeight: 36 }}
                            >
                                Copy
                            </Button>
                        </Box>
                    )}
                </Box>
            </Box>

            <Box
                sx={{
                    display: "flex", flexWrap: "wrap", gap: 4, alignItems: "flex-end",
                    px: { xs: 2, sm: 2.75 }, py: 1.75, borderTop: "1px solid", borderColor: "divider",
                }}
            >
                <Box>
                    <Typography sx={fieldLabelSx}>Role</Typography>
                    <Typography sx={{ fontSize: "0.85rem" }}>{label}</Typography>
                </Box>
                <Box>
                    <Typography sx={fieldLabelSx}>Issued</Typography>
                    <Typography sx={{ fontSize: "0.85rem", fontVariantNumeric: "tabular-nums" }}>
                        {new Date(issuedAt).toLocaleDateString()}
                    </Typography>
                </Box>
                <Box>
                    <Typography sx={fieldLabelSx}>Version</Typography>
                    <Typography sx={{ fontSize: "0.85rem", fontVariantNumeric: "tabular-nums" }}>{version}</Typography>
                </Box>
                <Box sx={{ ml: "auto" }}>
                    <StatusPill halves={[{ text: "Active", tone: "success", icon: "check" }]} />
                </Box>
            </Box>
        </Card>
    );
}
