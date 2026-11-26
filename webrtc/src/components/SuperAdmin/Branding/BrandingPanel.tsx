// Branding: the Host sets this deployment's name, welcome line, colours and brand mark. When it
// goes wrong the Host sees a preview that doesn't match the saved app, colours that didn't stick
// after "Save for everyone", a logo refused as too large or the wrong type, or an uploaded icon
// refused for not being transparent, or a "bad design" warning on an icon. Recolour, on by itself
// for a transparent SVG or PNG, draws the mark in the Host's colours in the app and outside it
// (relays, mobile app, stamped documents). "Upload separate logo instead" sets an organization
// icon for the organization list, or the whole instance.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Box, Button, Card, CircularProgress, Collapse, Stack, TextField, ToggleButton,
  ToggleButtonGroup, Typography,
} from "@mui/material";
import { ThemeProvider, alpha, getContrastRatio } from "@mui/material/styles";
import BalanceIcon from "@mui/icons-material/Balance";
import GavelIcon from "@mui/icons-material/Gavel";
import AccountBalanceIcon from "@mui/icons-material/AccountBalance";
import DescriptionIcon from "@mui/icons-material/Description";
import ShieldIcon from "@mui/icons-material/Shield";
import PolicyIcon from "@mui/icons-material/Policy";
import WorkspacesIcon from "@mui/icons-material/Workspaces";
import CheckIcon from "@mui/icons-material/Check";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import UploadIcon from "@mui/icons-material/Upload";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert, showConfirm } from "../../Utils/AlertContext";
import { HostPageHeader, SaveBar, StatusPill } from "../hostChrome";
import { useThemeState } from "../../States/ThemeState";
import { useBrandingState, type HostBranding, DEFAULT_PRODUCT_NAME } from "../../States/BrandingState";
import { lightTheme, darkTheme, applyBranding } from "../../../theme";
import {
  ICON_NOT_TRANSPARENT, builtInIconToPngDataUrl, pngHasTransparentBackground, resolveIconInk, svgFileToPngDataUrl,
  type IconInkToken, type TileBgToken, type TileInkChoice,
} from "../../Utils/brandIcon";
import IconLogoColours from "./IconLogoColours";
import OrgIconPicker from "./OrgIconPicker";
import { BRAND_PALETTES, matchPalette, isDefaultSelection, shouldExposeCustom } from "./brandingThemes";
import BrandingHelper from "./BrandingHelper";
import BrandLogoImage from "../../Misc/BrandLogoImage";
import { BrandGlyphView } from "../../Misc/BrandGlyph";
import { BrandIconMask } from "../../Misc/BrandIconTile";
import { landingBandBackground, landingDeepest, topBarBackground } from "../../Landing/landingHero";

/** Must match `BRAND_ICON_KEYS` in `src-rust/.../structs/host_branding.rs`. */
const ICON_CHOICES = [
  { key: "balance", label: "Scales", Icon: BalanceIcon },
  { key: "gavel", label: "Gavel", Icon: GavelIcon },
  { key: "account_balance", label: "Courthouse", Icon: AccountBalanceIcon },
  { key: "description", label: "Document", Icon: DescriptionIcon },
  { key: "shield", label: "Shield", Icon: ShieldIcon },
  { key: "policy", label: "Policy", Icon: PolicyIcon },
  { key: "workspaces", label: "Workspaces", Icon: WorkspacesIcon },
] as const;

/** Mirrors the server's ceiling so an oversized file is refused before it is read, not after. */
const MAX_LOGO_BYTES = 256 * 1024;
const ACCEPTED_BANNER_TYPES = ["image/png", "image/jpeg", "image/webp"];
/** SVG for the logo only: the server refuses one that carries scripts or outside links. */
const ACCEPTED_LOGO_TYPES = [...ACCEPTED_BANNER_TYPES, "image/svg+xml"];
const MAX_BANNER_BYTES = 2 * 1024 * 1024;

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Starting points, not a limit — the custom picker reaches everything else. Lower-case so a
 *  preset compares equal to what the server stores. */
const ACCENT_PRESETS = ["#1f6f78", "#8c5c46", "#1f3a5f", "#2c6a50", "#7b2d3b", "#44546a"] as const;
const SIDEBAR_PRESETS = ["#102d37", "#14181c", "#16243a", "#262b2e", "#2f2a26", "#1c2b25"] as const;
const HIGHLIGHT_PRESETS = ["#b8860b", "#c98a00", "#7a9a7e", "#a0522d", "#5f8fa8", "#8d6e63"] as const;

/** WCAG AA for body-size text. */
const READABLE_RATIO = 4.5;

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

/** A strip of equal colour bands: the combination is what gets judged, not a dot. */
function ColourStrip({ colours }: { colours: readonly string[] }) {
  return (
    <Box aria-hidden sx={{ display: "flex", height: 48, borderRadius: "8px", overflow: "hidden" }}>
      {colours.map((c, i) => <Box key={i} sx={{ flex: 1, bgcolor: c }} />)}
    </Box>
  );
}

/** One colour scheme as a compact card: its strip, its name, and a tick when chosen. */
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
        cursor: "pointer", borderRadius: "10px", p: 0.75, minWidth: 0,
        display: "flex", flexDirection: "column", gap: 0.75,
        border: "1px solid",
        borderColor: selected ? "primary.main" : "divider",
        bgcolor: selected ? "action.selected" : "transparent",
      }}
    >
      <ColourStrip colours={swatches} />
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 0.5, minWidth: 0 }}>
        <Typography noWrap sx={{ fontSize: "0.74rem" }}>{name}</Typography>
        {selected && <CheckIcon aria-hidden sx={{ fontSize: 14, color: "primary.main", flexShrink: 0 }} />}
      </Box>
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

/** The editable fields, as last saved: the save bar compares against these. */
interface BrandingFields {
  productName: string;
  welcomeLine: string;
  accent: string;
  sidebar: string;
  highlight: string;
  iconKey: string;
  logo: string | null;
  bannerImage: string | null;
  privacyOrgName: string;
  privacyOrgAddress: string;
  privacyContactName: string;
  privacyContactEmail: string;
  logoKind: "image" | "icon";
  iconTileBg: TileBgToken | "";
  iconTileInk: TileInkChoice | "";
  iconInkLight: IconInkToken | "";
  iconInkDark: IconInkToken | "";
  orgIcon: string | null;
  orgIconEverywhere: boolean;
}

const fieldsOf = (b: HostBranding): BrandingFields => ({
  productName: b.product_name ?? "",
  welcomeLine: b.welcome_line ?? "",
  accent: b.accent_color ?? "",
  sidebar: b.sidebar_color ?? "",
  highlight: b.highlight_color ?? "",
  iconKey: b.icon_key ?? "",
  logo: b.logo_data_url ?? null,
  bannerImage: b.banner_image_data_url ?? null,
  privacyOrgName: b.privacy_org_name ?? "",
  privacyOrgAddress: b.privacy_org_address ?? "",
  privacyContactName: b.privacy_contact_name ?? "",
  privacyContactEmail: b.privacy_contact_email ?? "",
  logoKind: b.logo_data_url && b.logo_kind === "icon" ? "icon" : "image",
  iconTileBg: b.icon_tile_bg ?? "",
  iconTileInk: b.icon_tile_ink ?? "",
  iconInkLight: b.icon_ink_light ?? "",
  iconInkDark: b.icon_ink_dark ?? "",
  orgIcon: b.org_icon_data_url ?? null,
  orgIconEverywhere: !!b.org_icon_data_url && b.org_icon_everywhere,
});

const readAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("unreadable")));
    reader.onerror = () => reject(new Error("unreadable"));
    reader.readAsDataURL(file);
  });

const dataUrlBytes = (url: string) => Math.floor(((url.length - url.indexOf(",") - 1) * 3) / 4);

/** Same shape the server enforces: one '@', a local part, a dotted domain, no whitespace. */
const PRIVACY_EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

const sectionLabelSx = { fontSize: "0.6rem", letterSpacing: "0.16em", textTransform: "uppercase", color: "text.secondary" } as const;

/**
 * Super-Admin-only branding pane: product name, three palette tokens, and an icon or uploaded
 * logo, for white-labelling an instance under a firm's own identity.
 *
 * The preview is a real `ThemeProvider` over the edited values rather than a mock-up, so what
 * it shows is what `applyBranding` will actually produce — the same function the app runs. It
 * has its own light/dark switch, so a Host can check the mode they are not using before saving
 * for everyone.
 *
 * An empty field clears that value back to the built-in default; the server reads `""` as
 * "clear" and an omitted key as "leave alone".
 */
function BrandingPanel() {
  const setStoreBranding = useBrandingState((s) => s.set);
  const appMode = useThemeState((s) => s.mode);

  const [productName, setProductName] = useState("");
  const [welcomeLine, setWelcomeLine] = useState("");
  const [accent, setAccent] = useState("");
  const [sidebar, setSidebar] = useState("");
  const [highlight, setHighlight] = useState("");
  const [iconKey, setIconKey] = useState("");
  const [logo, setLogo] = useState<string | null>(null);
  const [bannerImage, setBannerImage] = useState<string | null>(null);
  /** Whether the uploaded logo is a recolourable icon (stored as a PNG) rather than a picture. */
  const [logoAsIcon, setLogoAsIcon] = useState(false);
  /** The upload as it was before "Recolour as an icon" turned it into a PNG, to switch back to. */
  const [logoBeforeIcon, setLogoBeforeIcon] = useState<string | null>(null);
  /** The logo is the picked built-in icon drawn to a PNG for recolouring, not a file the Host uploaded. */
  const [builtInRecoloured, setBuiltInRecoloured] = useState(false);
  const [orgIcon, setOrgIcon] = useState<string | null>(null);
  const [orgIconEverywhere, setOrgIconEverywhere] = useState(false);
  const [separateOpen, setSeparateOpen] = useState(false);
  const [iconTileBg, setIconTileBg] = useState<TileBgToken | "">("");
  const [iconTileInk, setIconTileInk] = useState<TileInkChoice | "">("");
  const [iconInkLight, setIconInkLight] = useState<IconInkToken | "">("");
  const [iconInkDark, setIconInkDark] = useState<IconInkToken | "">("");
  const [privacyOrgName, setPrivacyOrgName] = useState("");
  const [privacyOrgAddress, setPrivacyOrgAddress] = useState("");
  const [privacyContactName, setPrivacyContactName] = useState("");
  const [privacyContactEmail, setPrivacyContactEmail] = useState("");
  const [saved, setSaved] = useState<BrandingFields | null>(null);
  const [previewMode, setPreviewMode] = useState<"light" | "dark">(appMode === "dark" ? "dark" : "light");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Opened on load only for colours no scheme accounts for; a manual toggle wins after that. */
  const [showCustom, setShowCustom] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLInputElement>(null);

  const restore = useCallback((f: BrandingFields) => {
    setProductName(f.productName);
    setWelcomeLine(f.welcomeLine);
    setAccent(f.accent);
    setSidebar(f.sidebar);
    setHighlight(f.highlight);
    setIconKey(f.iconKey);
    setLogo(f.logo);
    setBannerImage(f.bannerImage);
    setLogoAsIcon(!!f.logo && f.logoKind === "icon");
    setLogoBeforeIcon(null);
    setBuiltInRecoloured(false);
    setOrgIcon(f.orgIcon);
    setOrgIconEverywhere(f.orgIconEverywhere);
    setSeparateOpen(!!f.orgIcon);
    setIconTileBg(f.iconTileBg);
    setIconTileInk(f.iconTileInk);
    setIconInkLight(f.iconInkLight);
    setIconInkDark(f.iconInkDark);
    setPrivacyOrgName(f.privacyOrgName);
    setPrivacyOrgAddress(f.privacyOrgAddress);
    setPrivacyContactName(f.privacyContactName);
    setPrivacyContactEmail(f.privacyContactEmail);
  }, []);

  const hydrate = useCallback((b: HostBranding) => {
    const f = fieldsOf(b);
    restore(f);
    setSaved(f);
  }, [restore]);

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
  }, [hydrate]);

  const lightPreviewTheme = useMemo(
    () => applyBranding(lightTheme, { accent_color: accent, sidebar_color: sidebar, highlight_color: highlight }),
    [accent, sidebar, highlight],
  );
  const darkPreviewTheme = useMemo(
    () => applyBranding(darkTheme, { accent_color: accent, sidebar_color: sidebar, highlight_color: highlight }),
    [accent, sidebar, highlight],
  );
  const previewTheme = previewMode === "dark" ? darkPreviewTheme : lightPreviewTheme;

  const selection = { accent, sidebar, highlight };
  const activePalette = matchPalette(selection);
  const isDefaultScheme = isDefaultSelection(selection);
  const isCustom = !isDefaultScheme && !activePalette;

  const anyInvalid = [accent, sidebar, highlight].some((c) => c !== "" && !HEX.test(c));

  const current: BrandingFields = {
    productName, welcomeLine, accent, sidebar, highlight, iconKey, logo, bannerImage,
    privacyOrgName, privacyOrgAddress, privacyContactName, privacyContactEmail,
    logoKind: logo && logoAsIcon ? "icon" : "image",
    iconTileBg, iconTileInk, iconInkLight, iconInkDark, orgIcon, orgIconEverywhere,
  };
  const privacyEmailInvalid = privacyContactEmail.trim() !== "" && !PRIVACY_EMAIL.test(privacyContactEmail.trim());
  const dirty = saved !== null && (Object.keys(current) as (keyof BrandingFields)[]).some((k) => current[k] !== saved[k]);

  const buttonRatio = getContrastRatio(previewTheme.palette.primary.main, previewTheme.palette.primary.contrastText);
  const readable = buttonRatio >= READABLE_RATIO;

  /** An icon is stored as a PNG: an SVG is drawn to one here, and a PNG must have a clear canvas,
   *  because the app recolours it through its transparency. */
  /** `quiet` is the automatic try on upload: a logo that cannot be recoloured simply stays an
   *  image, so there is nothing to warn about. */
  const iconFromFile = async (file: File, { quiet = false } = {}): Promise<string | null> => {
    const warn = (message: string) => { if (!quiet) showAlert(message, "warning"); };
    if (file.type !== "image/svg+xml" && file.type !== "image/png") {
      warn("Only an SVG, or a PNG with a transparent background, can be recoloured.");
      return null;
    }
    try {
      let dataUrl: string;
      if (file.type === "image/svg+xml") {
        dataUrl = await svgFileToPngDataUrl(file);
      } else {
        dataUrl = await readAsDataUrl(file);
        if (!(await pngHasTransparentBackground(dataUrl))) {
          warn(ICON_NOT_TRANSPARENT);
          return null;
        }
      }
      if (dataUrlBytes(dataUrl) > MAX_LOGO_BYTES) {
        warn(`The icon must be smaller than ${MAX_LOGO_BYTES / 1024} KB.`);
        return null;
      }
      return dataUrl;
    } catch (err) {
      warn(err instanceof Error && err.message !== "unreadable" ? err.message : "That file could not be read.");
      return null;
    }
  };

  /** A built-in icon is a shape in the app, so recolouring it stores that shape as the icon PNG. */
  const recolourBuiltIn = async (key: string) => {
    const Icon = ICON_CHOICES.find((c) => c.key === key)?.Icon;
    if (!Icon) return;
    try {
      setLogo(await builtInIconToPngDataUrl(Icon));
      setLogoAsIcon(true);
      setBuiltInRecoloured(true);
    } catch (err) {
      showAlert(err instanceof Error ? err.message : "That icon could not be recoloured.", "warning");
    }
  };

  const setRecolour = async (on: boolean) => {
    if (!on) {
      if (builtInRecoloured) {
        setLogo(null);
        setBuiltInRecoloured(false);
      } else if (logoBeforeIcon) setLogo(logoBeforeIcon);
      setLogoBeforeIcon(null);
      setLogoAsIcon(false);
      return;
    }
    if (!logo) {
      if (iconKey) await recolourBuiltIn(iconKey);
      return;
    }
    const [head, payload = ""] = logo.split(",");
    const type = /^data:([^;]+)/.exec(head)?.[1] ?? "";
    const bytes = Uint8Array.from(atob(payload), (c) => c.charCodeAt(0));
    const icon = await iconFromFile(new File([bytes], "logo", { type }));
    if (!icon) return;
    setLogoBeforeIcon(logo);
    setLogo(icon);
    setLogoAsIcon(true);
  };

  /** Picking another built-in icon keeps a recolour on, drawn from the new shape. */
  const pickBuiltIn = (key: string, chosen: boolean) => {
    const next = chosen ? "" : key;
    setIconKey(next);
    if (builtInRecoloured && next) {
      void recolourBuiltIn(next);
      return;
    }
    setLogo(null);
    setLogoAsIcon(false);
    setBuiltInRecoloured(false);
  };

  const onPickOrgIcon = (file: File) => {
    if (!ACCEPTED_LOGO_TYPES.includes(file.type)) {
      showAlert("The organization icon must be a PNG, JPEG, WebP or SVG image.", "warning");
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      showAlert(`The organization icon must be smaller than ${MAX_LOGO_BYTES / 1024} KB.`, "warning");
      return;
    }
    readAsDataUrl(file).then(setOrgIcon).catch(() => showAlert("That file could not be read.", "danger"));
  };

  const onPickLogo = (file: File) => {
    setBuiltInRecoloured(false);
    if (logoAsIcon) {
      void iconFromFile(file).then((icon) => { if (icon) { setLogoBeforeIcon(null); setLogo(icon); } });
      return;
    }
    if (!ACCEPTED_LOGO_TYPES.includes(file.type)) {
      showAlert("The logo must be a PNG, JPEG, WebP or SVG image.", "warning");
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      showAlert(`The logo must be smaller than ${MAX_LOGO_BYTES / 1024} KB.`, "warning");
      return;
    }
    readAsDataUrl(file)
      .then(async (raw) => {
        setLogo(raw);
        // Recolour is how the logo looks in the app too, so a logo that can take it starts with it.
        const icon = await iconFromFile(file, { quiet: true });
        if (!icon) return;
        setLogoBeforeIcon(raw);
        setLogo(icon);
        setLogoAsIcon(true);
      })
      .catch(() => showAlert("That file could not be read.", "danger"));
  };

  const onPickBanner = (file: File) => {
    if (!ACCEPTED_BANNER_TYPES.includes(file.type)) {
      showAlert("The top bar image must be a PNG, JPEG or WebP image.", "warning");
      return;
    }
    if (file.size > MAX_BANNER_BYTES) {
      showAlert(`The top bar image must be smaller than ${MAX_BANNER_BYTES / (1024 * 1024)} MB.`, "warning");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setBannerImage(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => showAlert("That file could not be read.", "danger");
    reader.readAsDataURL(file);
  };

  const save = async () => {
    if (anyInvalid) {
      showAlert("Fix the highlighted colour before saving.", "warning");
      return;
    }
    if (privacyEmailInvalid) {
      showAlert("Fix the privacy contact email before saving.", "warning");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // Every field is sent on every save, so clearing one is expressible: "" means clear.
      const { data } = await api.put<HostBranding>("/api/host/branding", {
        product_name: productName,
        welcome_line: welcomeLine,
        accent_color: accent,
        sidebar_color: sidebar,
        highlight_color: highlight,
        icon_key: iconKey,
        logo_data_url: logo ?? "",
        logo_kind: current.logoKind,
        icon_tile_bg: iconTileBg,
        icon_tile_ink: iconTileInk,
        icon_ink_light: iconInkLight,
        icon_ink_dark: iconInkDark,
        org_icon_data_url: orgIcon ?? "",
        org_icon_everywhere: !!orgIcon && orgIconEverywhere,
        banner_image_data_url: bannerImage,
        privacy_org_name: privacyOrgName,
        privacy_org_address: privacyOrgAddress,
        privacy_contact_name: privacyContactName,
        privacy_contact_email: privacyContactEmail,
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

  /**
   * Clears every field AND saves, because a reset that only emptied the form looked like it
   * had reverted the instance while the server still held the old branding until someone
   * thought to press Save. Confirmed first: it is instance-wide and discards an uploaded logo.
   */
  const resetAll = async () => {
    const confirmed = await showConfirm(
      "Reset branding to defaults?",
      "This clears the name, colours, logo and banner for everyone on this deployment, and cannot be undone.",
      "Reset",
      "Cancel",
    );
    if (!confirmed) return;

    setSaving(true);
    setError(null);
    try {
      const { data } = await api.put<HostBranding>("/api/host/branding", {
        product_name: "", welcome_line: "", accent_color: "", sidebar_color: "",
        highlight_color: "", icon_key: "", logo_data_url: "",
        logo_kind: "", icon_tile_bg: "", icon_tile_ink: "", icon_ink_light: "", icon_ink_dark: "",
        org_icon_data_url: "", org_icon_everywhere: false,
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

  const uploadedLogo = builtInRecoloured ? null : logo;
  // A recoloured icon is drawn the way BrandGlyphView draws it in the app: its shape in the
  // Host's ink for that surface, never on the plate a plain image logo gets.
  const surfaceInk = {
    light: resolveIconInk(iconInkLight || null, "#FFFFFF", lightPreviewTheme),
    dark: resolveIconInk(iconInkDark || null, "#111827", darkPreviewTheme),
  };
  const draftBranding = {
    icon_key: iconKey || null, logo_data_url: logo, logo_kind: current.logoKind,
    icon_ink_light: iconInkLight || null, icon_ink_dark: iconInkDark || null,
    org_icon_data_url: orgIcon, org_icon_everywhere: orgIconEverywhere,
  };
  const previewName = (productName.trim() || DEFAULT_PRODUCT_NAME).toUpperCase();
  const brand = previewTheme.palette.brand;
  const effective = [
    { label: "Sidebar", value: sidebar, shown: brand.sidebar },
    { label: "Accent", value: accent, shown: previewTheme.palette.primary.main },
    { label: "Highlight", value: highlight, shown: brand.gold },
  ];

  return (
    <Box>
      <HostPageHeader title="Branding" eyebrow="White-labelling" />
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Name, colours and logo for this deployment. Leave a field empty to keep the built-in default.
      </Typography>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 2.5, alignItems: "flex-start" }}>
        <Stack spacing={2} sx={{ flex: "1 1 400px", minWidth: 0 }}>
          <Card sx={{ p: 2.25 }}>
            <Stack spacing={2}>
              <Typography sx={sectionLabelSx}>Name &amp; welcome</Typography>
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
                helperText={`Shown on the About page. Leave empty to show nothing. ${welcomeLine.length}/160`}
              />
            </Stack>
          </Card>

          <Card sx={{ p: 2.25 }}>
            <Stack spacing={2}>
              <Typography sx={sectionLabelSx}>Privacy notice contact</Typography>
              <Typography variant="caption" color="text.secondary">
                These appear on the public Privacy Notice. In most jurisdictions an unnamed operator or an
                unreachable privacy contact is itself a compliance problem, so fill in all four. Not cleared by
                "Reset to defaults".
              </Typography>
              <TextField
                label="Organisation name"
                value={privacyOrgName}
                onChange={(e) => setPrivacyOrgName(e.target.value)}
                size="small"
                fullWidth
                slotProps={{ htmlInput: { maxLength: 120 } }}
                helperText={`Registered name of the organisation operating this instance. ${privacyOrgName.length}/120`}
              />
              <TextField
                label="Organisation address"
                value={privacyOrgAddress}
                onChange={(e) => setPrivacyOrgAddress(e.target.value)}
                size="small"
                fullWidth
                multiline
                minRows={3}
                slotProps={{ htmlInput: { maxLength: 400 } }}
                helperText={`Postal address; line breaks are kept. ${privacyOrgAddress.length}/400`}
              />
              <TextField
                label="Privacy contact name"
                value={privacyContactName}
                onChange={(e) => setPrivacyContactName(e.target.value)}
                size="small"
                fullWidth
                slotProps={{ htmlInput: { maxLength: 120 } }}
                helperText={`Data protection officer or privacy contact, name or title. ${privacyContactName.length}/120`}
              />
              <TextField
                label="Privacy contact email"
                type="email"
                value={privacyContactEmail}
                onChange={(e) => setPrivacyContactEmail(e.target.value)}
                size="small"
                fullWidth
                error={privacyEmailInvalid}
                slotProps={{ htmlInput: { maxLength: 254 } }}
                helperText={privacyEmailInvalid ? "Enter an email address like name@example.org." : "Where people send privacy requests."}
              />
            </Stack>
          </Card>

          <Card sx={{ p: 2.25 }}>
            <Stack spacing={1.5}>
              <Typography sx={sectionLabelSx}>Theme colours</Typography>
              <Box
                role="radiogroup"
                aria-label="Colour scheme"
                sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1 }}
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
                sx={{ alignSelf: "flex-start", px: 0.5, textTransform: "none", textDecoration: "underline" }}
                aria-expanded={showCustom}
              >
                {showCustom
                  ? "Hide individual colours"
                  : isCustom ? "Set colours individually (custom colours in use)" : "Set colours individually"}
              </Button>

              <Collapse in={showCustom} unmountOnExit>
                <Stack spacing={2.25} sx={{ mt: 0.5 }}>
                  <Box
                    role="group"
                    aria-label="Your colours"
                    sx={{ display: "flex", flexDirection: "column", gap: 0.75, p: 0.75, borderRadius: "10px", border: "1px solid", borderColor: "divider" }}
                  >
                    <ColourStrip colours={effective.map((c) => c.shown)} />
                    <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 0.5 }}>
                      {effective.map((c) => (
                        <Box key={c.label} sx={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                          <Typography sx={{ fontSize: "0.74rem" }}>{c.label}</Typography>
                          <Typography sx={{ fontSize: "0.68rem", color: "text.secondary", fontFamily: "monospace" }}>
                            {c.value || "default"}
                          </Typography>
                        </Box>
                      ))}
                    </Box>
                  </Box>
                  <ColorField label="Accent" help="Buttons, links and highlights." presets={ACCENT_PRESETS} value={accent} onChange={setAccent} />
                  <ColorField label="Sidebar & table headers" help="The dashboard chrome. Text on it is contrasted automatically." presets={SIDEBAR_PRESETS} value={sidebar} onChange={setSidebar} />
                  <ColorField label="Highlight" help="Secondary brand accent." presets={HIGHLIGHT_PRESETS} value={highlight} onChange={setHighlight} />
                </Stack>
              </Collapse>

              <Alert severity={readable ? "success" : "warning"} sx={{ py: 0 }}>
                {readable
                  ? `Text on buttons is easy to read (${buttonRatio.toFixed(1)}:1). It switches to dark text on light colours by itself.`
                  : `Text on buttons is hard to read on this colour (${buttonRatio.toFixed(1)}:1). Pick a darker accent.`}
              </Alert>
              {anyInvalid && (
                <Typography variant="caption" color="error">Fix the highlighted colour before saving.</Typography>
              )}
            </Stack>
          </Card>

          <Card sx={{ p: 2.25 }}>
            {/* One mark, one choice. These were two controls and the server silently
                preferred the logo, so an instance could look like it had both set. */}
            <Typography sx={{ ...sectionLabelSx, mb: 1.25 }}>Brand mark</Typography>
            <Box
              role="radiogroup"
              aria-label="Brand mark"
              sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(88px, 1fr))", gap: 1 }}
            >
              {ICON_CHOICES.map(({ key, label, Icon }) => {
                const chosen = iconKey === key && (!logo || builtInRecoloured);
                return (
                  <Box
                    key={key}
                    role="radio"
                    aria-checked={chosen}
                    aria-label={label}
                    tabIndex={0}
                    onClick={() => pickBuiltIn(key, chosen)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickBuiltIn(key, chosen); }
                    }}
                    sx={{
                      position: "relative", display: "flex", flexDirection: "column", alignItems: "center", gap: 0.5,
                      py: 1.25, px: 0.5, borderRadius: 1.5, cursor: "pointer", minHeight: 76,
                      border: "2px solid", borderColor: chosen ? "primary.main" : "divider",
                      bgcolor: chosen ? (t) => alpha(t.palette.primary.main, 0.08) : "transparent",
                      color: chosen ? "primary.main" : "text.secondary",
                      transition: "border-color 120ms, background-color 120ms",
                      "&:hover": { borderColor: chosen ? "primary.main" : "text.disabled" },
                      "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
                    }}
                  >
                    {chosen && (
                      <CheckCircleIcon aria-hidden sx={{ position: "absolute", top: 4, right: 4, fontSize: 16 }} />
                    )}
                    <Icon sx={{ fontSize: 28 }} />
                    <Typography variant="caption" sx={{ fontWeight: chosen ? 700 : 500, lineHeight: 1.2 }}>{label}</Typography>
                  </Box>
                );
              })}
              <Box
                component="button"
                type="button"
                aria-label={uploadedLogo ? "Replace your logo" : "Upload your logo"}
                onClick={() => fileRef.current?.click()}
                onDragOver={(e: React.DragEvent) => e.preventDefault()}
                onDrop={(e: React.DragEvent) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) onPickLogo(f); }}
                sx={{
                  position: "relative", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
                  gap: 0.5, py: 1.25, px: 0.5, minHeight: 76, borderRadius: 1.5, cursor: "pointer", font: "inherit",
                  border: "2px dashed", borderColor: uploadedLogo ? "primary.main" : "divider",
                  bgcolor: uploadedLogo ? (t) => alpha(t.palette.primary.main, 0.08) : "transparent",
                  color: uploadedLogo ? "primary.main" : "text.secondary",
                  "&:hover": { borderColor: "primary.main" },
                }}
              >
                {uploadedLogo && logoAsIcon ? (
                  <BrandIconMask src={uploadedLogo} size={28} color={surfaceInk[previewMode]} testId="logo-surface-icon" />
                ) : uploadedLogo ? (
                  <BrandLogoImage src={uploadedLogo} height={28} maxWidth={72} ink={surfaceInk[previewMode]} />
                ) : (
                  <UploadIcon aria-hidden sx={{ fontSize: 28 }} />
                )}
                <Typography variant="caption" sx={{ fontWeight: 600, lineHeight: 1.2 }}>
                  {uploadedLogo ? "Your logo" : "Upload logo"}
                </Typography>
              </Box>
            </Box>

            <input
              ref={fileRef}
              data-testid="logo-file"
              type="file"
              accept={ACCEPTED_LOGO_TYPES.join(",")}
              hidden
              onChange={(e) => { const f = e.target.files?.[0]; if (f) onPickLogo(f); e.target.value = ""; }}
            />

            {logo && (
              <Box component="section" aria-label="Logo on light and dark" sx={{ mt: 1.5 }}>
                <Stack direction="row" spacing={1} sx={{ alignItems: "stretch" }}>
                  {([{ bg: "#FFFFFF", label: "On light", surface: "light" }, { bg: "#111827", label: "On dark", surface: "dark" }] as const).map((p) => (
                    <Box key={p.label} sx={{ flex: 1, minWidth: 0, border: "1px solid", borderColor: "divider", borderRadius: 1, overflow: "hidden" }}>
                      <Box sx={{ bgcolor: p.bg, display: "grid", placeItems: "center", height: 64 }}>
                        {logoAsIcon ? (
                          <BrandIconMask src={logo} size={36} color={surfaceInk[p.surface]} testId="logo-surface-icon" />
                        ) : (
                          <BrandLogoImage src={logo} height={36} maxWidth={140} surface={p.surface} ink={surfaceInk[p.surface]} />
                        )}
                      </Box>
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block", textAlign: "center", py: 0.25 }}>
                        {p.label}
                      </Typography>
                    </Box>
                  ))}
                </Stack>
                {!builtInRecoloured && (
                  <Button size="small" color="inherit" onClick={() => { setLogo(null); setLogoAsIcon(false); setLogoBeforeIcon(null); }} sx={{ mt: 0.75, textTransform: "none" }}>
                    Remove logo, use an icon
                  </Button>
                )}
              </Box>
            )}
            <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: "block" }}>
              Pick an icon, or upload or drop your logo: PNG, JPEG, WebP or SVG, up to {MAX_LOGO_BYTES / 1024} KB.
              A transparent SVG or PNG is drawn in a colour that stands out on each surface; any other
              logo gets a backing where it would not.
            </Typography>

            {(logo || iconKey) && (
              <Box component="section" aria-label="Logo colours" sx={{ mt: 2 }}>
                <Typography sx={{ ...sectionLabelSx, mb: 0.5 }}>Logo colours</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1 }}>
                  Recolour draws your logo in your theme colours, in the app and outside it. On by default
                  for a transparent SVG or PNG; a white icon on a transparent background works best.
                </Typography>
                <Button
                  role="switch"
                  aria-checked={logoAsIcon}
                  aria-label="Recolour as an icon"
                  size="small"
                  variant={logoAsIcon ? "contained" : "text"}
                  onClick={() => void setRecolour(!logoAsIcon)}
                  sx={{ textTransform: "none" }}
                >
                  Recolour
                </Button>

                {logoAsIcon && logo && (
                  <IconLogoColours
                    logo={logo}
                    lightTheme={lightPreviewTheme}
                    darkTheme={darkPreviewTheme}
                    inkLight={iconInkLight}
                    setInkLight={setIconInkLight}
                    inkDark={iconInkDark}
                    setInkDark={setIconInkDark}
                    tileBg={iconTileBg}
                    setTileBg={setIconTileBg}
                    tileInk={iconTileInk}
                    setTileInk={setIconTileInk}
                  />
                )}
              </Box>
            )}

            <Box component="section" aria-label="Organization icon" sx={{ mt: 2 }}>
              <Typography sx={{ ...sectionLabelSx, mb: 0.5 }}>Organization icon</Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1 }}>
                A different picture for the organization list and relays, shown as uploaded.
              </Typography>
              <Button
                size="small"
                variant={separateOpen || orgIcon ? "contained" : "text"}
                onClick={() => setSeparateOpen(true)}
                sx={{ textTransform: "none" }}
              >
                Upload separate logo instead
              </Button>
              {(separateOpen || orgIcon) && (
                <OrgIconPicker
                  icon={orgIcon}
                  everywhere={orgIconEverywhere}
                  accept={ACCEPTED_LOGO_TYPES.join(",")}
                  onPick={onPickOrgIcon}
                  onClear={() => { setOrgIcon(null); setOrgIconEverywhere(false); }}
                  onEverywhere={setOrgIconEverywhere}
                />
              )}
            </Box>
          </Card>

          <Card sx={{ p: 2.25 }}>
            <Typography sx={{ ...sectionLabelSx, mb: 1.25 }}>Top bar image</Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
              Shown behind the top bar of the public pages (landing, About, Privacy, Status) under a dark overlay.
            </Typography>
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
                <Button variant="outlined" size="small" onClick={() => bannerRef.current?.click()}>
                  {bannerImage ? "Replace top bar image" : "Upload top bar image"}
                </Button>
                {bannerImage && (
                  <Button size="small" color="inherit" onClick={() => setBannerImage(null)}>
                    Remove top bar image
                  </Button>
                )}
              </Stack>
              <input
                ref={bannerRef}
                data-testid="banner-file"
                type="file"
                accept={ACCEPTED_BANNER_TYPES.join(",")}
                hidden
                onChange={(e) => { const f = e.target.files?.[0]; if (f) onPickBanner(f); e.target.value = ""; }}
              />
              <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: "block" }}>
                PNG, JPEG or WebP, up to {MAX_BANNER_BYTES / (1024 * 1024)} MB.
              </Typography>
            </Box>
          </Card>

          <Button color="inherit" onClick={resetAll} disabled={saving} sx={{ alignSelf: "flex-start", textTransform: "none", color: "text.secondary" }}>
            Reset all to defaults
          </Button>
        </Stack>

        {/* Live preview: a real ThemeProvider over the edited values, not a mock-up. */}
        <Box
          component="section"
          aria-label="Preview of the dashboard"
          data-preview-mode={previewMode}
          sx={{ flex: "2 1 520px", minWidth: 0, display: "flex", flexDirection: "column", gap: 1.25, position: { md: "sticky" }, top: 16 }}
        >
          <BrandingHelper
            productName={productName}
            welcomeLine={welcomeLine}
            logo={logo}
            bannerImage={bannerImage}
            anyInvalid={anyInvalid}
          />
          <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
            <Typography sx={sectionLabelSx}>Preview of the dashboard</Typography>
            <ToggleButtonGroup
              exclusive
              size="small"
              value={previewMode}
              onChange={(_, next) => { if (next) setPreviewMode(next); }}
            >
              <ToggleButton value="light" sx={{ textTransform: "none", px: 1.5 }}>Light</ToggleButton>
              <ToggleButton value="dark" sx={{ textTransform: "none", px: 1.5 }}>Dark</ToggleButton>
            </ToggleButtonGroup>
          </Box>

          <ThemeProvider theme={previewTheme}>
            <Box sx={{ display: "flex", minHeight: 420, borderRadius: "12px", overflow: "hidden", border: "1px solid", borderColor: "divider", bgcolor: "background.default", color: "text.primary" }}>
              <Box sx={{ width: 190, flexShrink: 0, bgcolor: "brand.sidebar", color: "brand.onDark", p: 1.5, display: "flex", flexDirection: "column", gap: 0.25 }}>
                <Box data-testid="header-preview" sx={{ display: "flex", alignItems: "center", gap: 1, px: 0.75, pb: 1.75 }}>
                  <BrandGlyphView branding={draftBranding} size={22} surface="dark" />
                  <Typography noWrap sx={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 700, letterSpacing: "0.06em" }}>
                    {previewName}
                  </Typography>
                </Box>
                {["Lawyer onboarding", "Calendar", "Server logs", "Branding"].map((item, i) => (
                  <Box
                    key={item}
                    sx={{
                      px: 1, py: 0.9, borderRadius: "6px", fontSize: "0.8rem",
                      ...(i === 0
                        ? { bgcolor: "rgba(255,255,255,0.12)", boxShadow: (t) => `inset 0 -2px 0 ${t.palette.brand.gold}` }
                        : { opacity: 0.85 }),
                    }}
                  >
                    {item}
                  </Box>
                ))}
              </Box>
              <Box sx={{ flex: 1, minWidth: 0, p: 2.5, display: "flex", flexDirection: "column", gap: 1.5 }}>
                <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.6rem", fontWeight: 600 }}>
                  Lawyer applications
                </Typography>
                <Typography variant="body2" color={welcomeLine.trim() ? "text.primary" : "text.disabled"}>
                  {welcomeLine.trim() || "No welcome line"}
                </Typography>
                <Stack direction="row" spacing={1}>
                  <Button size="small" variant="contained">Review</Button>
                  <Button size="small" variant="outlined">Export</Button>
                </Stack>
                <Box sx={{ borderRadius: "8px", overflow: "hidden", border: "1px solid", borderColor: "divider", bgcolor: "background.paper" }}>
                  <Box sx={{ display: "flex", justifyContent: "space-between", px: 1.75, py: 1.1, bgcolor: "brand.thead", color: "brand.onDark", fontSize: "0.6rem", letterSpacing: "0.16em", textTransform: "uppercase" }}>
                    <span>Applicant</span><span>Status</span>
                  </Box>
                  {[["Atty. Maria Reyes", "3 days"], ["Atty. Jose Lim", "9 days"]].map(([who, days]) => (
                    <Box key={who} sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", px: 1.75, py: 1.1, fontSize: "0.82rem", borderTop: "1px solid", borderColor: "divider" }}>
                      <span>{who}</span>
                      <StatusPill halves={[{ text: "Pending", tone: "warning", icon: "clock" }, { text: days, tone: "plain" }]} />
                    </Box>
                  ))}
                </Box>
              </Box>
            </Box>
            {/* The landing page in miniature, built from the same helpers as the real one. */}
            <Typography sx={{ ...sectionLabelSx, mt: 1.5 }}>Preview of the landing page</Typography>
            <Box
              data-testid="landing-preview"
              sx={{ borderRadius: 1.5, overflow: "hidden", border: "1px solid", borderColor: "divider", bgcolor: "brand.desk" }}
            >
              <Box
                data-testid="topbar-preview"
                sx={{
                  px: 1.5, py: 1, display: "flex", alignItems: "center", gap: 1,
                  ...(bannerImage
                    ? { background: (t) => topBarBackground(t, bannerImage), color: "brand.onDark" }
                    : { bgcolor: "background.default", color: "text.primary", borderBottom: "1px solid", borderColor: "divider" }),
                }}
              >
                {/* The public pages are always light; the banner puts a dark overlay behind the bar. */}
                {(logo || orgIcon) && <BrandGlyphView branding={draftBranding} size={22} surface={bannerImage ? "dark" : "light"} />}
                <Typography sx={{ fontWeight: 700, fontSize: "0.85rem", overflowWrap: "anywhere" }}>
                  {productName.trim() || DEFAULT_PRODUCT_NAME}
                </Typography>
              </Box>
              {/* The lawyer listings band, with placeholder cards. */}
              <Box sx={{ background: (t) => landingBandBackground(t), px: 1.5, py: 1.25, borderBottom: "1px solid", borderColor: "divider" }}>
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
          <Typography variant="caption" color="text.secondary">
            Saving applies to everyone on this deployment.
          </Typography>
        </Box>
      </Box>

      <SaveBar
        open={dirty}
        message="Unsaved changes. Saving changes the look for everyone on this deployment."
        saveLabel="Save for everyone"
        saving={saving}
        onDiscard={() => { if (saved) restore(saved); }}
        onSave={save}
      />
    </Box>
  );
}

export default BrandingPanel;
