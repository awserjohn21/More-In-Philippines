// Grey loading shapes for pages inside the MoreInLaw app, drawn like what they stand in for: item
// cards with the phone app's corners, or rows with a round medallion and two lines. This runs while
// an app page waits for its data; if the loading shapes look boxed or misaligned against the page
// that replaces them, a page is using the website's own placeholders instead of these.

import { Box, Skeleton } from "@mui/material";
import { embedRowSx, embedRowsSx } from "./embedPatterns";

export function EmbedCardSkeletons({ count = 3, height = 120 }: { count?: number; height?: number }) {
  return (
    <Box aria-hidden sx={{ display: "grid", gap: 1.25 }}>
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} variant="rounded" height={height} sx={{ borderRadius: "18px" }} />
      ))}
    </Box>
  );
}

export function EmbedRowSkeletons({ count = 3 }: { count?: number }) {
  return (
    <Box aria-hidden sx={embedRowsSx}>
      {Array.from({ length: count }, (_, i) => (
        <Box key={i} sx={embedRowSx}>
          <Skeleton variant="circular" width={32} height={32} sx={{ flexShrink: 0 }} />
          <Box sx={{ flex: 1 }}>
            <Skeleton variant="text" width="55%" sx={{ fontSize: 15 }} />
            <Skeleton variant="text" width="35%" sx={{ fontSize: 13 }} />
          </Box>
        </Box>
      ))}
    </Box>
  );
}
