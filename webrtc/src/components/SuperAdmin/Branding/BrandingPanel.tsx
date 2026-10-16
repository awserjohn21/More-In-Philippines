import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Box, Button, Card, CircularProgress, Collapse, Divider, Stack, TextField, ToggleButton,
  ToggleButtonGroup, Typography,
} from "@mui/material";
import { ThemeProvider, alpha } from "@mui/material/styles";
import BalanceIcon from "@mui/icons-material/Balance";
import GavelIcon from "@mui/icons-material/Gavel";
import AccountBalanceIcon from "@mui/icons-material/AccountBalance";
import DescriptionIcon from "@mui/icons-material/Description";
import ShieldIcon from "@mui/icons-material/Shield";
import PolicyIcon from "@mui/icons-material/Policy";
import WorkspacesIcon from "@mui/icons-material/Workspaces";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert, showConfirm } from "../../Utils/AlertContext";
import { HostPageHeader } from "../hostChrome";
import { useThemeState } from "../../States/ThemeState";
import { useBrandingState, type HostBranding, DEFAULT_PRODUCT_NAME } from "../../States/BrandingState";
import { lightTheme, darkTheme, applyBranding } from "../../../theme";
import OrganizationListPicker from "./OrganizationListPicker";
import BrandingHelper from "./BrandingHelper";
import { landingDeepest, landingHeroBackground } from "../../Landing/landingHero";
import { BRAND_PALETTES, matchPalette, isDefaultSelection, shouldExposeCustom } from "./brandingThemes";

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

/** Matches the server's banner ceiling. */
const MAX_BANNER_BYTES = 2 * 1024 * 1024;
const MAX_HEADLINE = 80;

/** Extra field on the save response: whether the Nostr organization listing was updated. */
interface SaveResponse extends HostBranding {
  directory?: { configured: boolean; published: boolean; error: string | null };
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Starting points, not a limit — the custom picker reaches everything else. Lower-case so a
 *  preset compares equal to what the server stores. */
const ACCENT_PRESETS = ["#1f6f78", "#8c5c46", "#1f3a5f", "#2c6a50", "#7b2d3b", "#44546a"] as const;
const SIDEBAR_PRESETS = ["#102d37", "#14181c", "#16243a", "#262b2e", "#2f2a26", "#1c2b25"] as const;
const HIGHLIGHT_PRESETS = ["#b8860b", "#c98a00", "#7a9a7e", "#a0522d", "#5f8fa8", "#8d6e63"] as const;

/**
 * The custom-colour affordance. A bare `input[type=color]` paints itself with its own value,
 * so while a field is on its default it renders as a solid black circle — which reads as
 * "black is selected" when nothing is. The wheel sits underneath and the real input is
 * invisible on top of it, so the control looks like a colour picker at all times.
 */
function CustomColorButton({ label, value, onChange }: {
  label: string; value: string; onChange: (v: string) => void;
}) {
  return (
    <Box
      sx={{
        position: "relative", width: 32, height: 32, borderRadius: "50%", flexShrink: 0,
        background: "conic-gradient(#f44336,#ffeb3b,#4caf50,#00bcd4,#3f51b5,#9c27b0,#f44336)",
        border: "1px solid", borderColor: "divider",
      }}
    >
      <Box
        component="input"
        type="color"
        aria-label={`${label} — pick a custom colour`}
        value={HEX.test(value) ? value : "#000000"}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
        sx={{
          position: "absolute", inset: 0, width: "100%", height: "100%",
          opacity: 0, cursor: "pointer", border: 0, p: 0,
        }}
      />
    </Box>
  );
}

/** Stands in for a palette colour on the "Default" tile, which has no colours of its own. */
const DEFAULT_SWATCH = "#c9c4bd";

/** One colour scheme: three stacked bands, so the combination is what gets judged, not a dot. */
function PaletteChoice({ name, swatches, selected, onSelect }: {
  name: string; swatches: readonly string[]; selected: boolean; onSelect: () => void;
}) {
  return (
    <Box
      role="radio"
      aria-checked={selected}
      aria-label={name}
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(); } }}
      sx={{
        cursor: "pointer", borderRadius: 1, p: 0.75,
        border: "2px solid",
        borderColor: selected ? "primary.main" : "divider",
      }}
    >
      <Box sx={{ display: "flex", height: 34, borderRadius: 0.5, overflow: "hidden" }}>
        {swatches.map((c, i) => (
          <Box key={i} sx={{ flex: i === 1 ? 1.6 : 1, bgcolor: c }} />
        ))}
      </Box>
      <Typography
        variant="caption"
        sx={{ mt: 0.5, display: "block", textAlign: "center", lineHeight: 1.2 }}
        color={selected ? "primary.main" : "text.secondary"}
      >
        {name}
      </Typography>
    </Box>
  );
}

interface ColorFieldProps {
  label: string;
  help: string;
  value: string;
  presets: readonly string[];
  onChange: (v: string) => void;
}

/**
 * Swatches to click, plus the native picker for anything else — which is where the sliders
 * and the eyedropper live on every platform.
 *
 * Replaces a hex text field. Typing `#rrggbb` is not how anyone chooses a colour, and it was
 * the only control that could produce an invalid value at all; the picker cannot. The hex is
 * still shown, because a Host matching an existing brand needs to read it back.
 */
function ColorField({ label, help, value, presets, onChange }: ColorFieldProps) {
  const isDefault = value === "";
  return (
    <Box>
      <Stack direction="row" spacing={1} sx={{ alignItems: "baseline", mb: 0.75 }}>
        <Typography variant="subtitle2">{label}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ fontFamily: "monospace" }}>
          {isDefault ? "default" : value}
        </Typography>
      </Stack>

      <Stack
        role="radiogroup"
        aria-label={label}
        direction="row"
        spacing={1}
        sx={{ flexWrap: "wrap", gap: 1, alignItems: "center" }}
      >
        {presets.map((preset) => {
          const selected = value.toLowerCase() === preset;
          return (
            <Box
              key={preset}
              role="radio"
              aria-checked={selected}
              aria-label={`${label} ${preset}`}
              tabIndex={0}
              onClick={() => onChange(preset)}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") onChange(preset); }}
              sx={{
                width: 32, height: 32, borderRadius: "50%", cursor: "pointer", flexShrink: 0,
                bgcolor: preset,
                outline: selected ? "2px solid" : "1px solid",
                outlineColor: selected ? "text.primary" : "divider",
                outlineOffset: 2,
              }}
            />
          );
        })}

        {/* The OS picker — a wheel or sliders depending on platform, and the only way to reach
            a colour that is not on the row above. */}
        <CustomColorButton label={label} value={value} onChange={onChange} />

        {!isDefault && (
          <Button size="small" color="inherit" onClick={() => onChange("")} sx={{ minWidth: 0 }}>
            Reset
          </Button>
        )}
      </Stack>

      <Typography variant="caption" color="text.secondary" sx={{ mt: 0.75, display: "block" }}>
        {help}
      </Typography>
    </Box>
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
  const [welcomeLine, setWelcomeLine] = useState("");
  const [accent, setAccent] = useState("");
  const [sidebar, setSidebar] = useState("");
  const [highlight, setHighlight] = useState("");
  const [iconKey, setIconKey] = useState("");
  const [logo, setLogo] = useState<string | null>(null);
  const [bannerHeadline, setBannerHeadline] = useState("");
  const [bannerImage, setBannerImage] = useState<string | null>(null);
  const [directoryWarning, setDirectoryWarning] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Opened on load only for colours no scheme accounts for; a manual toggle wins after that. */
  const [showCustom, setShowCustom] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLInputElement>(null);

  const hydrate = (b: HostBranding) => {
    setProductName(b.product_name ?? "");
    setWelcomeLine(b.welcome_line ?? "");
    setAccent(b.accent_color ?? "");
    setSidebar(b.sidebar_color ?? "");
    setHighlight(b.highlight_color ?? "");
    setIconKey(b.icon_key ?? "");
    setLogo(b.logo_data_url ?? null);
    setBannerHeadline(b.banner_headline ?? "");
    setBannerImage(b.banner_image_data_url ?? null);
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await api.get<HostBranding>("/api/host_branding");
        if (cancelled) return;
        hydrate(data);
        setShowCustom(shouldExposeCustom({
          accent: data.accent_color ?? "",
          sidebar: data.sidebar_color ?? "",
          highlight: data.highlight_color ?? "",
        }));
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

  const selection = { accent, sidebar, highlight };
  const activePalette = matchPalette(selection);
  const isDefaultScheme = isDefaultSelection(selection);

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

  const onPickBanner = (file: File) => {
    if (!ACCEPTED_LOGO_TYPES.includes(file.type)) {
      showAlert("The banner image must be a PNG, JPEG or WebP image.", "warning");
      return;
    }
    if (file.size > MAX_BANNER_BYTES) {
      showAlert(`The banner image must be smaller than ${MAX_BANNER_BYTES / (1024 * 1024)} MB.`, "warning");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setBannerImage(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => showAlert("That file could not be read.", "danger");
    reader.readAsDataURL(file);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    setDirectoryWarning(null);
    try {
      // Every field is sent on every save, so clearing one is expressible: "" means clear.
      const { data } = await api.put<SaveResponse>("/api/superadmin/host_branding", {
        product_name: productName,
        welcome_line: welcomeLine,
        accent_color: accent,
        sidebar_color: sidebar,
        highlight_color: highlight,
        icon_key: iconKey,
        logo_data_url: logo ?? "",
        banner_headline: bannerHeadline.trim() || null,
        banner_image_data_url: bannerImage,
      });
      hydrate(data);
      // Push into the shared store so the rest of the app rebrands without a reload.
      setStoreBranding(data);
      if (data.directory?.configured && !data.directory.published) {
        setDirectoryWarning(
          `Saved, but the organization listing could not be updated on Nostr: ${data.directory.error ?? "unknown error"}`,
        );
      }
      showAlert("Branding saved.", "success");
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSaving(false);
    }
  };

  /**
   * Clears every field AND saves, because a reset that only emptied the form looked like it
   * had reverted the instance while the server still held the old branding until someone
   * thought to press Save. Confirmed first: it is instance-wide and discards an uploaded logo.
   */
  const resetAll = async () => {
    const confirmed = await showConfirm(
      "Reset branding to defaults?",
      "This clears the name, colours and logo for everyone on this deployment, and cannot be undone.",
      "Reset",
      "Cancel",
    );
    if (!confirmed) return;

    setSaving(true);
    setError(null);
    try {
      const { data } = await api.put<HostBranding>("/api/superadmin/host_branding", {
        product_name: "", welcome_line: "", accent_color: "", sidebar_color: "",
        highlight_color: "", icon_key: "", logo_data_url: "",
        banner_headline: null, banner_image_data_url: null,
      });
      hydrate(data);
      setStoreBranding(data);
      showAlert("Branding reset to defaults.", "success");
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}><CircularProgress /></Box>;
  }

  const ActiveIcon = ICON_CHOICES.find((c) => c.key === iconKey)?.Icon ?? BalanceIcon;
  const previewName = (productName.trim() || DEFAULT_PRODUCT_NAME).toUpperCase();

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
      {directoryWarning && <Alert severity="warning" sx={{ mb: 2 }}>{directoryWarning}</Alert>}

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

            <TextField
              label="Welcome line"
              value={welcomeLine}
              onChange={(e) => setWelcomeLine(e.target.value)}
              size="small"
              fullWidth
              slotProps={{ htmlInput: { maxLength: 160 } }}
              helperText={`Shown under your name on the home page. Leave empty to show nothing. ${welcomeLine.length}/160`}
            />

            <Divider />

            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.25 }}>Colour scheme</Typography>
              <Typography variant="caption" color="text.secondary" sx={{ mb: 1.25, display: "block" }}>
                Pick a scheme — each one sets all three colours to shades chosen to work together.
              </Typography>

              <Box
                role="radiogroup"
                aria-label="Colour scheme"
                sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(104px, 1fr))", gap: 1 }}
              >
                <PaletteChoice
                  name="Default"
                  swatches={[DEFAULT_SWATCH, DEFAULT_SWATCH, DEFAULT_SWATCH]}
                  selected={isDefaultScheme}
                  onSelect={() => { setAccent(""); setSidebar(""); setHighlight(""); }}
                />
                {BRAND_PALETTES.map((p) => (
                  <PaletteChoice
                    key={p.id}
                    name={p.name}
                    swatches={[p.sidebar, p.accent, p.highlight]}
                    selected={activePalette?.id === p.id}
                    onSelect={() => { setAccent(p.accent); setSidebar(p.sidebar); setHighlight(p.highlight); }}
                  />
                ))}
              </Box>

              <Button
                size="small"
                color="inherit"
                onClick={() => setShowCustom((v) => !v)}
                sx={{ mt: 1.5, px: 0.5 }}
                aria-expanded={showCustom}
              >
                {showCustom ? "Hide individual colours" : "Set colours individually"}
              </Button>

              <Collapse in={showCustom} unmountOnExit>
                <Stack spacing={2.5} sx={{ mt: 1.5 }}>
                  {!isDefaultScheme && !activePalette && (
                    <Typography variant="caption" color="text.secondary">
                      These colours are your own, not one of the schemes above.
                    </Typography>
                  )}
                  <ColorField label="Accent" help="Buttons, links and highlights." presets={ACCENT_PRESETS} value={accent} onChange={setAccent} />
                  <ColorField label="Sidebar & table headers" help="The dashboard chrome. Text on it is contrasted automatically." presets={SIDEBAR_PRESETS} value={sidebar} onChange={setSidebar} />
                  <ColorField label="Highlight" help="Secondary brand accent." presets={HIGHLIGHT_PRESETS} value={highlight} onChange={setHighlight} />
                </Stack>
              </Collapse>
            </Box>

            <Divider />

            <Box>
              {/* One mark, one choice. These were two controls and the server silently
                  preferred the logo, so an instance could look like it had both set. */}
              <Typography variant="subtitle2" sx={{ mb: 1 }}>Brand mark</Typography>
              <ToggleButtonGroup
                exclusive
                size="small"
                value={logo ? "image" : "icon"}
                onChange={(_, next) => {
                  if (!next) return;
                  // Switching is what clears the other, so the two can never both be set.
                  if (next === "icon") setLogo(null);
                  else setIconKey("");
                }}
                sx={{ mb: 1.5 }}
              >
                <ToggleButton value="icon">Icon</ToggleButton>
                <ToggleButton value="image">Image</ToggleButton>
              </ToggleButtonGroup>

              {logo ? (
                <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
                  <Box
                    component="img"
                    src={logo}
                    alt=""
                    sx={{ height: 44, maxWidth: 160, objectFit: "contain", border: "1px solid", borderColor: "divider", borderRadius: 1, p: 0.5 }}
                  />
                  <Button variant="outlined" size="small" onClick={() => fileRef.current?.click()}>
                    Replace
                  </Button>
                  <Button size="small" color="inherit" onClick={() => setLogo(null)}>
                    Use an icon
                  </Button>
                </Stack>
              ) : (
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
                  <Button variant="outlined" size="small" onClick={() => fileRef.current?.click()} sx={{ alignSelf: "center" }}>
                    Upload an image
                  </Button>
                </Stack>
              )}

              <input
                ref={fileRef}
                type="file"
                accept={ACCEPTED_LOGO_TYPES.join(",")}
                hidden
                onChange={(e) => { const f = e.target.files?.[0]; if (f) onPickLogo(f); e.target.value = ""; }}
              />
              <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: "block" }}>
                {logo
                  ? `PNG, JPEG or WebP, up to ${MAX_LOGO_BYTES / 1024} KB. SVG is not accepted.`
                  : "Pick one of the bundled icons, or upload your firm's own image."}
              </Typography>
            </Box>

            <Divider />

            <Box>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>Landing banner</Typography>
              <TextField
                label="Banner headline"
                value={bannerHeadline}
                onChange={(e) => setBannerHeadline(e.target.value)}
                size="small"
                fullWidth
                slotProps={{ htmlInput: { maxLength: MAX_HEADLINE } }}
                helperText={`Big heading on the home page. Leave empty to use the product name. ${bannerHeadline.length}/${MAX_HEADLINE}`}
              />
              <Box sx={{ mt: 1.5 }}>
                {bannerImage && (
                  <Box
                    component="img"
                    src={bannerImage}
                    alt=""
                    sx={{ display: "block", width: "100%", maxHeight: 120, objectFit: "cover", border: "1px solid", borderColor: "divider", borderRadius: 1, mb: 1 }}
                  />
                )}
                <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", gap: 1 }}>
                  <Button variant="outlined" size="small" onClick={() => bannerRef.current?.click()} sx={{ minHeight: 44 }}>
                    {bannerImage ? "Replace banner image" : "Upload banner image"}
                  </Button>
                  {bannerImage && (
                    <Button size="small" color="inherit" onClick={() => setBannerImage(null)} sx={{ minHeight: 44 }}>
                      Remove banner image
                    </Button>
                  )}
                </Stack>
                <input
                  ref={bannerRef}
                  data-testid="banner-file"
                  type="file"
                  accept={ACCEPTED_LOGO_TYPES.join(",")}
                  hidden
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) onPickBanner(f); e.target.value = ""; }}
                />
                <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: "block" }}>
                  PNG, JPEG or WebP, up to {MAX_BANNER_BYTES / (1024 * 1024)} MB. Shown behind the headline with a dark overlay.
                </Typography>
              </Box>
            </Box>

            <Divider />

            <OrganizationListPicker />

            <Divider />

            <Stack direction="row" spacing={1}>
              <Button variant="contained" onClick={save} disabled={saving || anyInvalid}>
                {saving ? "Saving…" : "Save branding"}
              </Button>
              <Button color="inherit" onClick={resetAll} disabled={saving}>
                Reset all to defaults
              </Button>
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
          <BrandingHelper
            productName={productName}
            welcomeLine={welcomeLine}
            logo={logo}
            bannerHeadline={bannerHeadline}
            bannerImage={bannerImage}
            anyInvalid={anyInvalid}
          />
          <Typography variant="subtitle2" sx={{ mb: 1.5 }}>Preview</Typography>
          <ThemeProvider theme={previewTheme}>
            <Box sx={{ borderRadius: 1.5, overflow: "hidden", border: "1px solid", borderColor: "divider" }}>
              <Box data-testid="header-preview" sx={{ bgcolor: "brand.sidebar", color: "brand.onDark", px: 2, py: 1.5, display: "flex", alignItems: "center", gap: 1 }}>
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
            {/* The landing page in miniature, built from the same helpers as the real one. */}
            <Typography variant="overline" sx={{ display: "block", mt: 2, mb: 0.5, color: "text.secondary" }}>
              Landing page
            </Typography>
            <Box
              data-testid="landing-preview"
              sx={{ borderRadius: 1.5, overflow: "hidden", border: "1px solid", borderColor: "divider", bgcolor: "brand.desk" }}
            >
              <Box
                data-testid="banner-preview"
                sx={{
                  px: 2, py: 3, textAlign: "center", color: "brand.onDark",
                  background: (t) => landingHeroBackground(t, bannerImage),
                }}
              >
                {logo && (
                  <Box component="img" src={logo} alt="" sx={{ display: "block", mx: "auto", mb: 1, maxHeight: 28, maxWidth: 120, objectFit: "contain" }} />
                )}
                <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 700, fontSize: "1.5rem", lineHeight: 1.1, overflowWrap: "anywhere" }}>
                  {bannerHeadline.trim() || productName.trim() || DEFAULT_PRODUCT_NAME}
                </Typography>
                <Box
                  aria-hidden
                  sx={{
                    width: 48, height: 2, mx: "auto", my: 1, borderRadius: 2,
                    background: (t) => `linear-gradient(90deg, transparent, ${t.palette.brand.goldBright}, transparent)`,
                  }}
                />
                {welcomeLine.trim() ? (
                  <Typography data-testid="welcome-preview" sx={{ fontSize: "0.85rem", lineHeight: 1.45, color: (t) => alpha(t.palette.brand.onDark, 0.72), overflowWrap: "anywhere" }}>
                    {welcomeLine}
                  </Typography>
                ) : (
                  <Typography sx={{ fontSize: "0.75rem", fontStyle: "italic", color: (t) => alpha(t.palette.brand.onDark, 0.45) }}>
                    No welcome line yet
                  </Typography>
                )}
              </Box>
              {/* The lawyer listings band, with placeholder cards. */}
              <Box sx={{ bgcolor: "brand.band", px: 1.5, py: 1.25, borderBottom: "1px solid", borderColor: "divider" }}>
                <Box sx={{ borderLeft: "3px solid", borderColor: "brand.gold", pl: 0.75, mb: 1 }}>
                  <Typography sx={{ fontSize: "0.75rem", fontWeight: 600 }}>Find a lawyer</Typography>
                </Box>
                <Stack direction="row" spacing={1}>
                  {[0, 1, 2].map((i) => (
                    <Box key={i} sx={{ flex: 1, height: 34, borderRadius: 1, bgcolor: "background.paper", border: "1px solid", borderColor: "divider" }} />
                  ))}
                </Stack>
              </Box>
              <Box sx={{ bgcolor: (t) => landingDeepest(t), px: 1.5, py: 0.5 }}>
                <Typography sx={{ fontSize: "0.65rem", color: (t) => alpha(t.palette.brand.onDark, 0.72) }}>
                  © {productName.trim() || DEFAULT_PRODUCT_NAME}
                </Typography>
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
