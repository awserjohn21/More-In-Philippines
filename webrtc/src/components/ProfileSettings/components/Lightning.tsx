import { Box, Typography, TextField, Button, Stack } from "@mui/material";

export default function LightningSettings() {
  return (
    <Box>
      <Box
        sx={{
          borderLeft: "3px solid",
          borderColor: "primary.light",
          pl: 1.5,
          py: 0.75,
          bgcolor: "grey.50",
          borderRadius: "0 4px 4px 0",
          mb: 3,
        }}
      >
        <Typography variant="body2" color="text.secondary">
          A Lightning URL (lud16) lets others send you Bitcoin micropayments directly.
          This is optional — leave it empty if you don't use Bitcoin Lightning.
        </Typography>
      </Box>

      <Stack spacing={2.5}>
        <TextField
          label="Lightning URL"
          placeholder="Enter Lightning URL"
          size="small"
          fullWidth
        />
        <Button
          variant="contained"
          size="large"
          fullWidth
          sx={{ textTransform: "none", fontWeight: 600 }}
        >
          Update Lightning
        </Button>
      </Stack>
    </Box>
  );
}
