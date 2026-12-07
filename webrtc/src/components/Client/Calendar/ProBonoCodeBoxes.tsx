// The pro bono code as four boxes of four, used in the app's booking screen only. Typing moves to the
// next box, Backspace in an empty box goes back, and pasting the whole code fills all four.
import { useRef } from "react";
import { Box, TextField, Typography } from "@mui/material";
import { proBonoChunks, typeIntoChunk } from "../../Utils/proBonoCode";

export default function ProBonoCodeBoxes({
  code,
  disabled,
  onChange,
}: {
  code: string;
  disabled?: boolean;
  onChange: (code: string) => void;
}) {
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const chunks = proBonoChunks(code);

  const put = (index: number, raw: string) => {
    const next = typeIntoChunk(code, index, raw);
    onChange(next.code);
    boxes.current[next.focus]?.focus();
  };

  return (
    <Box sx={{ mb: 2 }}>
      <Box role="group" aria-label="Pro Bono Code" sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
        {chunks.map((chunk, i) => (
          <Box key={i} sx={{ display: "contents" }}>
            {i > 0 && <Typography sx={{ color: "text.secondary" }}>–</Typography>}
            <TextField
              value={chunk}
              disabled={disabled}
              inputRef={(el) => {
                boxes.current[i] = el;
              }}
              onChange={(e) => put(i, e.target.value)}
              onPaste={(e) => {
                e.preventDefault();
                put(i, e.clipboardData.getData("text"));
              }}
              onKeyDown={(e) => {
                if (e.key === "Backspace" && !chunk && i > 0) boxes.current[i - 1]?.focus();
              }}
              sx={{ flex: 1, minWidth: 0 }}
              slotProps={{
                htmlInput: {
                  "aria-label": `Code part ${i + 1}`,
                  autoCapitalize: "characters",
                  autoComplete: "off",
                  spellCheck: false,
                  style: { textAlign: "center", fontFamily: "monospace", fontSize: "1.1rem", letterSpacing: "0.14em", padding: "16px 4px" },
                },
              }}
            />
          </Box>
        ))}
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.75, ml: 0.5 }}>
        Paste the whole code into the first box.
      </Typography>
    </Box>
  );
}
