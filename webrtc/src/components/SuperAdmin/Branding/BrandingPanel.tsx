import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Box, Button, Card, CircularProgress, Divider, Stack, TextField, Typography,
} from "@mui/material";
import { ThemeProvider } from "@mui/material/styles";
import BalanceIcon from "@mui/icons-material/Balance";
import GavelIcon from "@mui/icons-material/Gavel";
import AccountBalanceIcon from "@mui/icons-material/AccountBalance";
import DescriptionIcon from "@mui/icons-material/Description";
import ShieldIcon from "@mui/icons-material/Shield";
import PolicyIcon from "@mui/icons-material/Policy";
import WorkspacesIcon from "@mui/icons-material/Workspaces";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { HostPageHeader } from "../hostChrome";
import { useThemeState } from "../../States/ThemeState";
import { useBrandingState, type HostBranding, DEFAULT_PRODUCT_NAME } from "../../States/BrandingState";
import { lightTheme, darkTheme, applyBranding } from "../../../theme";

/** Must match `BRAND_ICON_KEYS` in `src-rust/.../structs/host_branding.rs`. */
const ICON_CHOICES = [
  { key: "balance", Icon: BalanceIcon },
  { key: "gavel", Icon: GavelIcon },
  { key: "account_balance", Icon: AccountBalanceIcon },
  { key: "description", Icon: DescriptionIcon },
  { key: "shield", Icon: ShieldIcon },
  { key: "policy", Icon: PolicyIcon },
  { key: "workspaces", Icon: WorkspacesIcon },
] as const;

/** Mirrors the server's ceiling so an oversized file is refused before it is read, not after. */
const MAX_LOGO_BYTES = 256 * 1024;
const ACCEPTED_LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];

const HEX = /^#[0-9a-fA-F]{6}$/;

interface ColorFieldProps {
  label: string;
  help: string;
  value: string;
  onChange: (v: string) => void;
}

/** A hex field paired with the native colour picker. The text input stays authoritative so a
 *  Host can paste a brand hex rather than hunt for it on a wheel. */
function ColorField({ label, help, value, onChange }: ColorFieldProps) {
  const invalid = value !== "" && !HEX.test(value);
  return (
    <Stack direction="row" spacing={1.5} sx={{ alignItems: "flex-start" }}>
      <Box
        component="input"
        type="color"
        aria-label={`${label} colour picker`}
        value={HEX.test(value) ? value : "#000000"}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
        sx={{ width: 44, height: 44, p: 0, border: "1px solid", borderColor: "divider", borderRadius: 1, bgcolor: "transparent", cursor: "pointer", flexShrink: 0 }}
      />
      <TextField
        label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="#1f6f78"
        size="small"
        fullWidth
        error={invalid}
        helperText={invalid ? "Use #rrggbb, for example #1f6f78." : help}
      />
    </Stack>
  );
}

/**
 * Super-Admin-only branding pane: product name, three palette tokens, and an icon or uploaded
 * logo, for white-labelling an instance under a firm's own identity.
 *
 * The preview is a real `ThemeProvider` over the edited values rather than a mock-up, so what
 * it shows is what `applyBranding` will actually produce — the same function the app runs.
 *
 * An empty field clears that value back to the built-in default; the server reads `""` as
 * "clear" and an omitted key as "leave alone".
 */
function BrandingPanel() {
  const setStoreBranding = useBrandingState((s) => s.set);
  const mode = useThemeState((s) => s.mode);

  const [productName, setProductName] = useState("");
  const [accent, setAccent] = useState("");
  const [sidebar, setSidebar] = useState("");
  const [highlight, setHighlight] = useState("");
  const [iconKey, setIconKey] = useState("");
  const [logo, setLogo] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const hydrate = (b: HostBranding) => {
    setProductName(b.product_name ?? "");
    setAccent(b.accent_color ?? "");
    setSidebar(b.sidebar_color ?? "");
    setHighlight(b.highlight_color ?? "");
    setIconKey(b.icon_key ?? "");
    setLogo(b.logo_data_url ?? null);
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await api.get<HostBranding>("/api/host_branding");
        if (!cancelled) hydrate(data);
      } catch (err) {
        if (!cancelled) setError(extractApiError(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const previewTheme = useMemo(
    () => applyBranding(mode === "dark" ? darkTheme : lightTheme, {
      accent_color: accent,
      sidebar_color: sidebar,
      highlight_color: highlight,
    }),
    [mode, accent, sidebar, highlight],
  );

  const anyInvalid = [accent, sidebar, highlight].some((c) => c !== "" && !HEX.test(c));

  const onPickLogo = (file: File) => {
    if (!ACCEPTED_LOGO_TYPES.includes(file.type)) {
      showAlert("The logo must be a PNG, JPEG or WebP image.", "warning");
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      showAlert(`The logo must be smaller than ${MAX_LOGO_BYTES / 1024} KB.`, "warning");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setLogo(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => showAlert("That file could not be read.", "danger");
    reader.readAsDataURL(file);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      // Every field is sent on every save, so clearing one is expressible: "" means clear.
      const { data } = await api.put<HostBranding>("/api/superadmin/host_branding", {
        product_name: productName,
        accent_color: accent,
        sidebar_color: sidebar,
        highlight_color: highlight,
        icon_key: iconKey,
        logo_data_url: logo ?? "",
      });
      hydrate(data);
      // Push into the shared store so the rest of the app rebrands without a reload.
      setStoreBranding(data);
      showAlert("Branding saved.", "success");
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const resetAll = () => {
    setProductName(""); setAccent(""); setSidebar(""); setHighlight("");
    setIconKey(""); setLogo(null);
  };

  if (loading) {
    return <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}><CircularProgress /></Box>;
  }

  const ActiveIcon = ICON_CHOICES.find((c) => c.key === iconKey)?.Icon ?? BalanceIcon;
  const previewName = productName.trim() ? productName.toUpperCase() : "AUTO DRAFTER";

  return (
    <Box>
      <HostPageHeader
        title="Branding"
        eyebrow="White-labelling"
      />
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Name, colours and logo for this deployment. Leave a field empty to keep the built-in default.
      </Typography>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      <Stack direction={{ xs: "column", md: "row" }} spacing={2} sx={{ alignItems: "flex-start" }}>
        <Card sx={{ p: 2.5, flex: 1, minWidth: 0 }}>
          <Stack spacing={2.5}>
            <TextField
              label="Product name"
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              placeholder={DEFAULT_PRODUCT_NAME}
              size="small"
              fullWidth
              slotProps={{ htmlInput: { maxLength: 60 } }}
              helperText="Shown in the wordmark, page titles and exported files."
            />

            <Divider />

            <ColorField label="Accent" help="Buttons, links and highlights." value={accent} onChange={setAccent} />
            <ColorField label="Sidebar & table headers" help="The dark dashboard chrome." value={sidebar} onChange={setSidebar} />
            <ColorField label="Highlight" help="Secondary brand accent." value={highlight} onChange={setHighlight} />

            <Divider />

            <Box>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>Brand icon</Typography>
              <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", gap: 1 }}>
                {ICON_CHOICES.map(({ key, Icon }) => (
                  <Box
                    key={key}
                    role="radio"
                    aria-checked={iconKey === key}
                    aria-label={key}
                    tabIndex={0}
                    onClick={() => setIconKey(iconKey === key ? "" : key)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setIconKey(iconKey === key ? "" : key); }}
                    sx={{
                      display: "grid", placeItems: "center", width: 44, height: 44,
                      borderRadius: 1, cursor: "pointer",
                      border: "2px solid",
                      borderColor: iconKey === key ? "primary.main" : "divider",
                      color: iconKey === key ? "primary.main" : "text.secondary",
                    }}
                  >
                    <Icon />
                  </Box>
                ))}
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: "block" }}>
                An uploaded logo replaces the icon.
              </Typography>
            </Box>

            <Box>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>Logo</Typography>
              <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                <Button variant="outlined" size="small" onClick={() => fileRef.current?.click()}>
                  {logo ? "Replace" : "Upload"}
                </Button>
                {logo && <Button size="small" color="inherit" onClick={() => setLogo(null)}>Remove</Button>}
                <input
                  ref={fileRef}
                  type="file"
                  accept={ACCEPTED_LOGO_TYPES.join(",")}
                  hidden
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) onPickLogo(f); e.target.value = ""; }}
                />
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: "block" }}>
                PNG, JPEG or WebP, up to {MAX_LOGO_BYTES / 1024} KB. SVG is not accepted.
              </Typography>
            </Box>

            <Stack direction="row" spacing={1}>
              <Button variant="contained" onClick={save} disabled={saving || anyInvalid}>
                {saving ? "Saving…" : "Save branding"}
              </Button>
              <Button color="inherit" onClick={resetAll} disabled={saving}>Reset to defaults</Button>
            </Stack>
            {anyInvalid && (
              <Typography variant="caption" color="error">
                Fix the highlighted colour before saving.
              </Typography>
            )}
          </Stack>
        </Card>

        {/* Live preview: a real ThemeProvider over the edited values, not a mock-up. */}
        <Card sx={{ p: 2.5, flex: 1, minWidth: 0, position: { md: "sticky" }, top: 16 }}>
          <Typography variant="subtitle2" sx={{ mb: 1.5 }}>Preview</Typography>
          <ThemeProvider theme={previewTheme}>
            <Box sx={{ borderRadius: 1.5, overflow: "hidden", border: "1px solid", borderColor: "divider" }}>
              <Box sx={{ bgcolor: "brand.sidebar", color: "brand.onDark", px: 2, py: 1.5, display: "flex", alignItems: "center", gap: 1 }}>
                {logo
                  ? <Box component="img" src={logo} alt="" sx={{ height: 24, maxWidth: 110, objectFit: "contain" }} />
                  : <ActiveIcon sx={{ fontSize: 24 }} />}
                <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 700, letterSpacing: "0.02em" }}>
                  {previewName}
                </Typography>
              </Box>
              <Box sx={{ bgcolor: "background.paper", p: 2 }}>
                <Stack spacing={1.5}>
                  <Typography variant="body2" color="text.secondary">
                    Consultation with a client
                  </Typography>
                  <Stack direction="row" spacing={1}>
                    <Button size="small" variant="contained">Primary action</Button>
                    <Button size="small" variant="outlined">Secondary</Button>
                  </Stack>
                  <Box sx={{ bgcolor: "brand.thead", color: "brand.onDark", px: 1.5, py: 0.75, borderRadius: 0.5 }}>
                    <Typography variant="caption">Table header</Typography>
                  </Box>
                </Stack>
              </Box>
            </Box>
          </ThemeProvider>
          <Typography variant="caption" color="text.secondary" sx={{ mt: 1.5, display: "block" }}>
            Preview follows your current {mode} mode. Saving applies to everyone on this deployment.
          </Typography>
        </Card>
      </Stack>
    </Box>
  );
}

export default BrandingPanel;
