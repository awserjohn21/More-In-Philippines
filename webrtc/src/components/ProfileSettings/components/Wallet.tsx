import { useState } from "react";
import { Box, Typography, TextField, Button, Stack, InputAdornment, Divider } from "@mui/material";
import BoltIcon from "@mui/icons-material/Bolt";
import CurrencyBitcoinIcon from "@mui/icons-material/CurrencyBitcoin";
import { publishMetadata } from "../../Utils/NostrUtilsMan";
import { publishMetadataExtension } from "../../Utils/NostrUtilsExt";
import { fetchMetadata, convertToHex } from "../../Utils/NostrUtilsGlobal";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { PAYWALL_SERVER_URL } from "../../../config/api";

interface Props {
  npub: string;
  lnUrl: string;
  setLnUrl: (v: string) => void;
  onchainAddress: string;
  setOnchainAddress: (v: string) => void;
  isLawyer: boolean;
  consultationFee: number | null;
  setConsultationFee: (v: number | null) => void;
}

/** Wallet/payments tab: lud16 address (all users) + on-chain payout wallet & consultation fee (lawyers). */
export default function WalletSettings({
  npub,
  lnUrl,
  setLnUrl,
  onchainAddress,
  setOnchainAddress,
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
      // On-chain address is DB-only (no Nostr equivalent).
      if (isLawyer) {
        await api.patch("/db_api/user/payment_settings", {
          lightning_contact: address,
          onchain_address: onchainAddress.trim() || undefined,
          consultation_fee_sats: consultationFee ?? undefined,
        });
      }

      showAlert("Wallet settings saved!", "success");

      // Non-blocking LNURL/LUD-21 probe (lawyers only): warn — but never block — if the
      // saved lud16 won't resolve or lacks LUD-21 `verify`. Without verify, client
      // Lightning payments fall back to the slower custodial BTCPay path instead of
      // settling directly to the lawyer.
      if (isLawyer && address) {
        try {
          const params = new URLSearchParams({ address });
          if (consultationFee) params.set("amount_sats", String(consultationFee));
          const res = await fetch(`${PAYWALL_SERVER_URL}/probe-lnurl?${params.toString()}`);
          const probe = await res.json();
          if (!probe.resolves) {
            showAlert(
              "Saved — but your Lightning address couldn't be reached. Clients may be unable to pay by Lightning; double-check the address.",
              "warning",
            );
          } else if (!probe.supports_verify) {
            showAlert(
              "Saved. Note: this Lightning address doesn't support instant confirmation (LUD-21), so client payments will use a slower custodial fallback.",
              "warning",
            );
          }
        } catch {
          // Best-effort only; a probe failure must never affect the save.
        }
      }
    } catch (err) {
      console.error(err);
      showAlert(extractApiError(err) || "Failed to save wallet settings.", "danger");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Box>
      <Typography variant="caption"
      sx={{
          fontWeight: 800,
          fontSize: 20,
          letterSpacing: 0.5,
          color: "text.primary",
          display: "block",
      }}>Wallet</Typography>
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
            ? "These wallets receive clients' booking payments. Lightning is used for instant payments; the on-chain Bitcoin address is used when a client pays on-chain. Set your consultation fee below."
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
            label="Bitcoin address (on-chain)"
            placeholder="bc1q… or 1… / 3…"
            value={onchainAddress}
            onChange={(e) => setOnchainAddress(e.target.value)}
            size="small"
            fullWidth
            helperText="Where on-chain booking payments are forwarded. Leave empty to disable on-chain payments."
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <CurrencyBitcoinIcon fontSize="small" color="warning" />
                  </InputAdornment>
                ),
              },
            }}
          />
        )}

        <Divider sx={{ my: 3 }} />

        <Typography variant="caption"
        sx={{
            fontWeight: 800,
            fontSize: 20,
            letterSpacing: 0.5,
            color: "text.primary",
            display: "block",
          }}>Consultation Fee</Typography>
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
