import { useEffect, useRef, useState } from "react";
import { Box } from "@mui/material";
import { keyframes } from "@mui/system";
import {
    flashOverlayCss,
    FLASH_SWEEP_MS,
    FLASH_Z_INDEX,
    FlashStepColor,
} from "./livenessFlash";

const CLEAR = "rgba(0, 0, 0, 0)";
const FADE_OUT_MS = 300;

/** Each new colour drops in from the top, covering the one before it. */
const sweepDown = keyframes`
  from { clip-path: inset(0 0 100% 0); }
  to   { clip-path: inset(0 0 0% 0); }
`;

/**
 * Full-viewport overlay for the liveness colour-flash check.
 *
 * Two stacked layers: the previous step's colour sits underneath, and the new
 * one sweeps down over it. Mid-sweep both are visible with a moving boundary —
 * the sequence therefore reads as continuous downward motion rather than the
 * overlay appearing and disappearing once per colour.
 *
 * The overlay deliberately covers the camera preview too, so the colour washes
 * over the lawyer's own face on screen. That costs nothing: the camera senses
 * real light in the room, not what is painted on the page, and covering that
 * area means slightly more of the screen is emitting the colour being measured.
 *
 * Colours are translucent so the page stays visible throughout — see
 * FLASH_OPACITY in livenessFlash.ts for why that still measures reliably.
 */
const LivenessFlashOverlay = ({ flashColor }: { flashColor: FlashStepColor | null }) => {
    const [mounted, setMounted] = useState(false);
    const [visible, setVisible] = useState(false);
    // `seq` increments per step purely to re-key the sweeping layer, which
    // restarts its animation — a CSS transition would not replay on its own.
    const [layer, setLayer] = useState({ under: CLEAR, over: CLEAR, seq: 0 });
    const unmountTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    useEffect(() => {
        // Loose nullish check on purpose: an absent prop arrives as undefined, which a
        // strict `!== null` treats as a real colour and then crashes looking it up.
        if (flashColor != null) {
            clearTimeout(unmountTimer.current);
            setMounted(true);
            setVisible(true);
            setLayer((prev) => ({
                under: prev.over,
                over: flashOverlayCss(flashColor),
                seq: prev.seq + 1,
            }));
            return;
        }

        setVisible(false);
        unmountTimer.current = setTimeout(() => {
            setMounted(false);
            setLayer({ under: CLEAR, over: CLEAR, seq: 0 });
        }, FADE_OUT_MS);
        return () => clearTimeout(unmountTimer.current);
    }, [flashColor]);

    if (!mounted) return null;

    return (
        <Box
            data-testid="liveness-flash-overlay"
            sx={{
                position: "fixed",
                inset: 0,
                zIndex: FLASH_Z_INDEX,
                pointerEvents: "none",
                backgroundColor: layer.under,
                opacity: visible ? 1 : 0,
                transition: `opacity ${FADE_OUT_MS}ms ease`,
            }}
        >
            <Box
                key={layer.seq}
                sx={{
                    position: "absolute",
                    inset: 0,
                    backgroundColor: layer.over,
                    animation: `${sweepDown} ${FLASH_SWEEP_MS}ms ease-out forwards`,
                    "@media (prefers-reduced-motion: reduce)": { animation: "none" },
                }}
            />
        </Box>
    );
};

export default LivenessFlashOverlay;
