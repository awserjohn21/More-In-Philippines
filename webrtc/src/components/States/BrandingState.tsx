import { create } from "zustand";
import api from "../Utils/apiClient";
import type { IconInkToken, TileBgToken, TileInkChoice } from "../Utils/brandIcon";

/** One mode's colours for an organization's screens, worked out by the server. */
export interface OrgPalette {
  surface: string;
  card: string;
  border: string;
  text: string;
  muted: string;
  disabled: string;
  accent: string;
  on_accent: string;
  bar: string;
  on_bar: string;
  highlight: string;
  mark_ink: string;
}

/** Mirrors the backend `HostBrandingResponse`. `null` on a field means "built-in default". */
export interface HostBranding {
  product_name: string | null;
  welcome_line: string | null;
  accent_color: string | null;
  sidebar_color: string | null;
  highlight_color: string | null;
  icon_key: string | null;
  logo_data_url: string | null;
  banner_headline: string | null;
  banner_image_data_url: string | null;
  /** Who is accountable for personal data on this instance, shown in the privacy notice. */
  privacy_org_name: string | null;
  privacy_org_address: string | null;
  privacy_contact_name: string | null;
  privacy_contact_email: string | null;
  /** How `logo_data_url` is drawn: as uploaded, or as an icon recoloured by the Host's choices. */
  logo_kind: "image" | "icon";
  /** The logo shown outside the app: tile colour (`null` is the accent) and which of the two icon
   *  colours below it uses (`null` is the dark-surface one). */
  icon_tile_bg: TileBgToken | null;
  icon_tile_ink: TileInkChoice | null;
  /** The icon's colour on light and on dark surfaces; `null` or `auto` is white or black by contrast. */
  icon_ink_light: IconInkToken | null;
  icon_ink_dark: IconInkToken | null;
  /** `null` before the first read, or from a server that does not send them. */
  palettes: { light: OrgPalette; dark: OrgPalette } | null;
  /** A separate icon for the organization list, drawn as uploaded; with `org_icon_everywhere` it
   *  also replaces the logo across the instance. */
  org_icon_data_url: string | null;
  org_icon_everywhere: boolean;
}

export const EMPTY_BRANDING: HostBranding = {
  product_name: null,
  welcome_line: null,
  accent_color: null,
  sidebar_color: null,
  highlight_color: null,
  icon_key: null,
  logo_data_url: null,
  banner_headline: null,
  banner_image_data_url: null,
  privacy_org_name: null,
  privacy_org_address: null,
  privacy_contact_name: null,
  privacy_contact_email: null,
  logo_kind: "image",
  icon_tile_bg: null,
  icon_tile_ink: null,
  icon_ink_light: null,
  icon_ink_dark: null,
  palettes: null,
  org_icon_data_url: null,
  org_icon_everywhere: false,
};

/** The name shown wherever branding has not been set. */
export const DEFAULT_PRODUCT_NAME = "MoreInLaw";

interface BrandingStore {
  branding: HostBranding;
  /** The organization's name in the directory (`HOST_ORG_NAME`); null on a site not registered. */
  orgName: string | null;
  loaded: boolean;
  load: () => Promise<void>;
  /** Applied after a successful save so the whole app rebrands without a reload. */
  set: (branding: HostBranding) => void;
}

/**
 * Instance-wide white-label config, fetched once at boot from the public
 * `GET /api/host_branding`.
 *
 * Not persisted: it is server-owned and cheap to refetch, and a cached copy in localStorage
 * would keep showing the old firm's name after a rebrand.
 */
export const useBrandingState = create<BrandingStore>((set, get) => ({
  branding: EMPTY_BRANDING,
  orgName: null,
  loaded: false,

  load: async () => {
    if (get().loaded) return;
    // Separate requests: a site with no Host identity (local dev, not yet registered) answers
    // 503 there, and that must not cost it its branding.
    const identity = api
      .get<{ name?: string | null }>("/api/host_identity")
      .then(({ data }) => data.name?.trim() || null, () => null);
    try {
      const { data } = await api.get<HostBranding>("/api/host_branding");
      set({ branding: { ...EMPTY_BRANDING, ...data }, orgName: await identity, loaded: true });
    } catch {
      // Branding is decoration: an instance that cannot reach this endpoint should still
      // render, under the built-in defaults, rather than block on it. `loaded` stays false
      // so a later mount retries.
    }
  },

  set: (branding) => set({ branding, loaded: true }),
}));

/** Which organization's site this is: its directory name, else its branding name, else ours. */
export function useOrgName(): string {
  const orgName = useBrandingState((s) => s.orgName);
  const productName = useProductName();
  return orgName || productName;
}

/** The product name to display, falling back to the built-in one. */
export function useProductName(): string {
  return useBrandingState((s) => s.branding.product_name) || DEFAULT_PRODUCT_NAME;
}
