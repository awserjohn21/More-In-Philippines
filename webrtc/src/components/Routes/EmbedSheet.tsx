import { lazy, Suspense, useCallback, useState } from "react";
import { useAppNavigate, useIsEmbedded } from "../../hooks/useAppNavigate";
import { EMBED_PREFIX, toAppPath } from "./embedRoutes";

// Lazy: the pages inside are only needed once something is opened under /app.
const EmbedSheetView = lazy(() => import("./EmbedSheetView"));

/**
 * Opens `to` as a sheet over the current page when embedded, and navigates to it as before
 * everywhere else. Render `element` once in the page that calls `open`. `notice` is what a
 * finished flow asked the page to say after the sheet closed; show it, then `clearNotice`.
 */
export function useEmbedSheet() {
  const embedded = useIsEmbedded();
  const navigate = useAppNavigate();
  const [target, setTarget] = useState<{ to: string; state: unknown } | null>(null);

  const open = useCallback(
    (to: string, state?: unknown) => {
      if (embedded) setTarget({ to: toAppPath(EMBED_PREFIX, to), state: state ?? null });
      else if (state === undefined) navigate(to);
      else navigate(to, { state });
    },
    [embedded, navigate],
  );
  const [notice, setNotice] = useState<string | undefined>();
  const close = useCallback((finishedWith?: string) => {
    setTarget(null);
    if (finishedWith) setNotice(finishedWith);
  }, []);
  const clearNotice = useCallback(() => setNotice(undefined), []);
  const leave = useCallback(
    (to: string, state: unknown) => {
      setTarget(null);
      navigate(to, { state });
    },
    [navigate],
  );

  const element = target ? (
    <Suspense fallback={null}>
      <EmbedSheetView to={target.to} state={target.state} onClose={close} onLeave={leave} />
    </Suspense>
  ) : null;
  return { open, element, notice, clearNotice };
}
