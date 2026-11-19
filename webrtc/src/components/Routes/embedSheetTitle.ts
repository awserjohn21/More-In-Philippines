// Lets a page inside the phone app's booking sheet name the sheet's title bar, so a step such as
// paying reads "Pay with XBTPay" instead of the generic "Request consult". Without it the bar
// would keep the title of the page, whatever step the client is on. This runs while a client
// is paying inside the app, and does nothing anywhere else.
import { createContext, useContext, useEffect } from "react";

export const EmbedSheetTitleContext = createContext<((title: string | null) => void) | null>(null);

/** Names the sheet's title bar while the calling page is on screen; no-op outside the sheet. */
export function useEmbedSheetTitle(title: string | null) {
  const setTitle = useContext(EmbedSheetTitleContext);
  useEffect(() => {
    if (!setTitle) return;
    setTitle(title);
    return () => setTitle(null);
  }, [setTitle, title]);
}
