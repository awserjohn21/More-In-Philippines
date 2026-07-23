import { useState } from "react";
import { Box, Typography, TextField, Button, Stack, InputAdornment } from "@mui/material";
import BoltIcon from "@mui/icons-material/Bolt";
import { publishMetadata } from "../../Utils/NostrUtilsMan";
import { publishMetadataExtension } from "../../Utils/NostrUtilsExt";
import { fetchMetadata, convertToHex } from "../../Utils/NostrUtilsGlobal";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";

interface Props {
  npub: string;
  lnUrl: string;
  setLnUrl: (v: string) => void;
  isLawyer: boolean;
  consultationFee: number | null;
  setConsultationFee: (v: number | null) => void;
}

/** Lightning/payments tab: lud16 address (all users) + payout wallet & consultation fee (lawyers). */
export default function LightningSettings({
  npub,
  lnUrl,
  setLnUrl,
  isLawyer,
  consultationFee,
  setConsultationFee,
}: Props) {
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
      const signerType = accountInfo.signerType;
      const address = lnUrl.trim();

      // kind-0 replaces the ENTIRE profile on publish, so fetch the current metadata
      // and override only lud16 — otherwise we'd wipe name/picture/bio/etc.
      const pubkey = convertToHex(npub);
      const current = (pubkey ? await fetchMetadata(pubkey) : null) || {};
      const opts = {
        displayName: current.display_name || current.name || "",
        bio: current.about,
        lnUrl: address,
        profilePicture: current.picture,
        banner: current.banner,
        address: current.address,
        geohash: current.geohash,
        label: current.label,
      };

      if (signerType === "nip-07") await publishMetadataExtension(opts);
      else await publishMetadata(accountInfo.nsec, opts);

      // Lawyers additionally persist the payout wallet + fee to the DB — this is what
      // the paywall reads when generating a booking invoice. Clients skip this.
      if (isLawyer) {
        await api.patch("/db_api/user/payment_settings", {
          lightning_contact: address,
          consultation_fee_sats: consultationFee ?? undefined,
        });
      }

      showAlert("Payment settings saved!", "success");
    } catch (err) {
      console.error(err);
      showAlert(extractApiError(err) || "Failed to save payment settings.", "danger");
    } finally {
      setSaving(false);
    }
  };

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
          {isLawyer
            ? "Your Lightning address is where clients' booking payments are sent. Set your consultation fee below — both are used when a client pays to book you."
            : "A Lightning address (lud16) lets others send you Bitcoin — e.g. tips or zaps. This is optional; leave it empty if you don't use Lightning."}
        </Typography>
      </Box>

      <Stack spacing={2.5}>
        <TextField
          label="Lightning address (lud16)"
          placeholder="you@walletofsatoshi.com"
          value={lnUrl}
          onChange={(e) => setLnUrl(e.target.value)}
          size="small"
          fullWidth
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <BoltIcon fontSize="small" color="warning" />
                </InputAdornment>
              ),
            },
          }}
        />

        {isLawyer && (
          <TextField
            label="Consultation fee (sats)"
            type="number"
            value={consultationFee ?? ""}
            onChange={(e) =>
              setConsultationFee(e.target.value === "" ? null : Number(e.target.value))
            }
            size="small"
            fullWidth
            helperText="Amount a client pays to book a consultation with you."
          />
        )}

        <Button
          variant="contained"
          size="large"
          fullWidth
          onClick={handleSave}
          disabled={saving}
          sx={{ textTransform: "none", fontWeight: 600 }}
        >
          {saving ? "Saving…" : "Save payment settings"}
        </Button>
      </Stack>
    </Box>
  );
}
