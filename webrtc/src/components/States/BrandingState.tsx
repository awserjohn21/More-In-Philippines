import { create } from "zustand";
import api from "../Utils/apiClient";
import type { IconInkToken, TileBgToken, TileInkChoice } from "../Utils/brandIcon";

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
};

/** The name shown wherever branding has not been set. */
export const DEFAULT_PRODUCT_NAME = "MoreInLaw";

interface BrandingStore {
  branding: HostBranding;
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
  loaded: false,

  load: async () => {
    if (get().loaded) return;
    try {
      const { data } = await api.get<HostBranding>("/api/host_branding");
      set({ branding: { ...EMPTY_BRANDING, ...data }, loaded: true });
    } catch {
      // Branding is decoration: an instance that cannot reach this endpoint should still
      // render, under the built-in defaults, rather than block on it. `loaded` stays false
      // so a later mount retries.
    }
  },

  set: (branding) => set({ branding, loaded: true }),
}));

/** The product name to display, falling back to the built-in one. */
export function useProductName(): string {
  return useBrandingState((s) => s.branding.product_name) || DEFAULT_PRODUCT_NAME;
}
