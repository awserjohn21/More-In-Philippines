import { useCallback, useEffect, useRef, useState } from "react";
import { Box, Button, Paper, Popper, Typography } from "@mui/material";
import api from "../Utils/apiClient";
import { useTokenState } from "../States/AuthStates";
import { isEmbedPath } from "../Routes/embedRoutes";
import { stepsForRole, stepsPresentIn, isTourRole, type TourStep } from "./tourSteps";

/**
 * One-time walkthrough for accounts that have never seen one.
 *
 * Mounted once at the root beside `<Routes/>`. The server decides whether a tour is
 * owed and for which role; this renders it and reports completion. Dismissing counts as
 * completing — otherwise anyone who closes it gets it again forever.
 */
export default function GuidedTour() {
  const accessToken = useTokenState((s) => s.accessToken);

  const [steps, setSteps] = useState<TourStep[]>([]);
  const [index, setIndex] = useState(0);
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const asked = useRef(false);

  // Ask once per session. StrictMode mounts twice in dev, hence the ref rather than a dep.
  useEffect(() => {
    // Its anchors are the top-bar tabs the embed omits, and finishing it is recorded server-side.
    if (!accessToken || asked.current || isEmbedPath(window.location.pathname)) return;
    asked.current = true;
    let cancelled = false;
    (async () => {
      try {
        const { data } = await api.get<{ tour: string | null }>("/api/account/tour");
        if (cancelled || !isTourRole(data?.tour)) return;
        // Wait a tick so the page the user landed on has rendered its anchors.
        setTimeout(() => {
          if (!cancelled) setSteps(stepsPresentIn(stepsForRole(data.tour as string), document));
        }, 600);
      } catch {
        // A tour is decoration. If it can't load, the app carries on without it.
      }
    })();
    return () => { cancelled = true; };
  }, [accessToken]);

  const finish = useCallback(() => {
    setSteps([]);
    setIndex(0);
    api.post("/api/account/tour/complete").catch(() => {
      // Idempotent server-side; a failure here just means they may see it once more.
    });
  }, []);

  const step = steps[index];

  // Re-measure on scroll and resize: the anchor is a real element in a scrolling page, and a
  // spotlight that stays where the element used to be is worse than none.
  useEffect(() => {
    if (!step) return;
    const find = () =>
      step.anchor
        ? (document.querySelector(`[data-tour="${step.anchor}"]`) as HTMLElement | null)
        : null;

    const measure = () => {
      const el = find();
      setAnchorEl(el);
      setRect(el ? el.getBoundingClientRect() : null);
    };
    measure();

    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [step]);

  // Escape closes it, same as the Skip button.
  useEffect(() => {
    if (!step) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") finish(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, finish]);

  if (!accessToken || !step) return null;

  const last = index === steps.length - 1;
  const card = (
    <Paper elevation={8} sx={{ maxWidth: 340, p: 2.25, borderRadius: 2 }}>
      <Typography variant="overline" sx={{ color: "text.secondary", letterSpacing: "0.1em" }}>
        {index + 1} of {steps.length}
      </Typography>
      <Typography variant="subtitle1" sx={{ fontWeight: 600, mt: 0.25, mb: 0.75 }}>
        {step.title}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {step.body}
      </Typography>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
        <Button size="small" color="inherit" onClick={finish} sx={{ mr: "auto" }}>
          {last ? "Close" : "Skip"}
        </Button>
        {index > 0 && (
          <Button size="small" color="inherit" onClick={() => setIndex((i) => i - 1)}>
            Back
          </Button>
        )}
        <Button
          size="small"
          variant="contained"
          onClick={() => (last ? finish() : setIndex((i) => i + 1))}
        >
          {last ? "Done" : "Next"}
        </Button>
      </Box>
    </Paper>
  );

  return (
    <>
      {/* Dimmer. Pointer events stay on it so a stray click doesn't fire something behind. */}
      <Box
        onClick={(e) => e.stopPropagation()}
        sx={{ position: "fixed", inset: 0, bgcolor: "rgba(0,0,0,0.45)", zIndex: 1400 }}
      />
      {/* Spotlight: a ring around the anchor rather than a mask, which keeps it readable on
          either theme without compositing tricks. */}
      {rect && (
        <Box
          sx={{
            position: "fixed",
            top: rect.top - 6,
            left: rect.left - 6,
            width: rect.width + 12,
            height: rect.height + 12,
            borderRadius: 1.5,
            border: "2px solid",
            borderColor: "primary.main",
            boxShadow: "0 0 0 9999px rgba(0,0,0,0.0)",
            pointerEvents: "none",
            zIndex: 1401,
          }}
        />
      )}

      {anchorEl ? (
        <Popper open anchorEl={anchorEl} placement="bottom-start" sx={{ zIndex: 1402 }}>
          <Box sx={{ mt: 1.5 }}>{card}</Box>
        </Popper>
      ) : (
        <Box
          sx={{
            position: "fixed",
            inset: 0,
            display: "grid",
            placeItems: "center",
            zIndex: 1402,
            p: 2,
            pointerEvents: "none",
          }}
        >
          <Box sx={{ pointerEvents: "auto" }}>{card}</Box>
        </Box>
      )}
    </>
  );
}
