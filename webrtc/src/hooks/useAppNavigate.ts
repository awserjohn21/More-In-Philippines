import { useCallback } from "react";
import { useLocation, useNavigate, type NavigateOptions, type To } from "react-router-dom";
import { isEmbedPath, toAppPath } from "../components/Routes/embedRoutes";

export function useIsEmbedded(): boolean {
  return isEmbedPath(useLocation().pathname);
}

/** `useNavigate` that stays under the embed prefix when the current page is under it. */
export function useAppNavigate() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  return useCallback(
    (to: To | number, options?: NavigateOptions) => {
      if (typeof to === "number") return navigate(to);
      const target = typeof to === "string" ? toAppPath(pathname, to) : to;
      return options === undefined ? navigate(target) : navigate(target, options);
    },
    [navigate, pathname],
  );
}
