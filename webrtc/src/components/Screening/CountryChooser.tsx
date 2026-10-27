import { useState } from "react";
import { Alert, Autocomplete, Box, Button, Card, CardContent, CircularProgress, TextField, Typography } from "@mui/material";
import MyLocationOutlinedIcon from "@mui/icons-material/MyLocationOutlined";
import { COUNTRIES, type CountryOption } from "../Utils/countries";
import { checkLocation, setAccountCountry } from "../Utils/accountCountry";
import { applyLocation } from "../Utils/countryChoice";
import { extractApiError } from "../Utils/apiClient";

/**
 * "Where are you based?": the account's country, which decides whether Pro Bono needs a
 * Certificate of Indigency (only in the Philippines). "Use my location" asks the device once and
 * keeps only whether it is in the Philippines; elsewhere the user picks their country.
 */
export default function CountryChooser({
  initial,
  onChosen,
}: {
  initial: string | null;
  onChosen: (country: string) => void;
}) {
  const [country, setCountry] = useState<string | null>(initial);
  const [locating, setLocating] = useState(false);
  const [locationNote, setLocationNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const locate = async () => {
    setLocating(true);
    setLocationNote(null);
    const where = await checkLocation();
    setLocating(false);
    setCountry((current) => applyLocation(current, where));
    if (where === "in_philippines") {
      setLocationNote("You are in the Philippines.");
    } else if (where === "outside_philippines") {
      setLocationNote("You are outside the Philippines. Choose your country below.");
    } else {
      setLocationNote("Your location is not available. Choose your country below.");
    }
  };

  const save = async () => {
    if (!country) return;
    setSaving(true);
    setError(null);
    try {
      onChosen(await setAccountCountry(country));
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card elevation={0} sx={{ border: "1px solid", borderColor: "divider", borderRadius: 2 }}>
      <CardContent sx={{ p: 3 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 0.5 }}>
          Where are you based?
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          In the Philippines, Pro Bono needs a Certificate of Indigency from your barangay. Elsewhere,
          you only tell the lawyer why you are asking. Your exact location is never saved.
        </Typography>
        <Button
          variant="outlined"
          startIcon={locating ? <CircularProgress size={16} /> : <MyLocationOutlinedIcon />}
          onClick={() => void locate()}
          disabled={locating || saving}
          sx={{ mb: 2 }}
        >
          Use my location
        </Button>
        {locationNote && (
          <Typography variant="body2" sx={{ mb: 2 }}>
            {locationNote}
          </Typography>
        )}
        <Autocomplete<CountryOption>
          options={COUNTRIES}
          value={COUNTRIES.find((c) => c.code === country) ?? null}
          onChange={(_, option) => setCountry(option?.code ?? null)}
          getOptionLabel={(c) => `${c.flag} ${c.label}`}
          isOptionEqualToValue={(a, b) => a.code === b.code}
          renderInput={(params) => <TextField {...params} label="Country" />}
          disabled={saving || locating}
          sx={{ mb: 2 }}
        />
        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}
        <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
          <Button variant="contained" onClick={() => void save()} disabled={!country || saving}>
            {saving ? "Saving…" : "Continue"}
          </Button>
        </Box>
      </CardContent>
    </Card>
  );
}
