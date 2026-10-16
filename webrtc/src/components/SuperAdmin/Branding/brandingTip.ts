/** What the Branding page has filled in so far, as the helper reads it. */
export interface BrandingHelperState {
  productName: string;
  welcomeLine: string;
  logo: string | null;
  bannerHeadline: string;
  bannerImage: string | null;
  anyInvalid: boolean;
}

/** The one tip worth showing next: the first thing still missing, most important first. */
export function brandingTip(s: BrandingHelperState): string {
  if (s.anyInvalid) return "One of the colours isn't a hex code yet, like #1F4E5F. Fix it and I'll repaint the preview.";
  if (!s.productName.trim()) return "Start with your firm's name. It goes on the login header and the landing page.";
  if (!s.logo) return "Add your logo next. A PNG, JPEG or WebP shows up in the header and on the landing page.";
  if (!s.welcomeLine.trim()) return "A short welcome line under your name helps visitors feel at home.";
  if (!s.bannerHeadline.trim() && !s.bannerImage) return "Try a banner headline or image to make the landing page yours.";
  return "Looking good! Check the preview below, then save when you're ready.";
}
