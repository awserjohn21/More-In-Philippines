import { useState } from "react";
import { Box, Typography, TextField, Button, Stack, InputAdornment, Divider } from "@mui/material";
import BoltIcon from "@mui/icons-material/Bolt";
import StorefrontIcon from "@mui/icons-material/Storefront";
import LinkIcon from "@mui/icons-material/Link";
import KeyIcon from "@mui/icons-material/Key";
import HubIcon from "@mui/icons-material/Hub";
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
  isLawyer: boolean;
  consultationFee: number | null;
  setConsultationFee: (v: number | null) => void;
  btcpayUrl: string;
  setBtcpayUrl: (v: string) => void;
  btcpayStoreId: string;
  setBtcpayStoreId: (v: string) => void;
  // Whether an encrypted API key is already stored server-side. The key itself is
  // never sent back to the client, so this drives the "configured" hint/placeholder.
  btcpayConfigured: boolean;
  // Same "configured" convention as btcpayConfigured, for the NWC connection string.
  nwcConfigured: boolean;
  bolt12Offer: string;
  setBolt12Offer: (v: string) => void;
}

/** Wallet/payments tab: lud16 address (all users) + on-chain payout wallet & consultation fee (lawyers). */
export default function WalletSettings({
  npub,
  lnUrl,
  setLnUrl,
  isLawyer,
  consultationFee,
  setConsultationFee,
  btcpayUrl,
  setBtcpayUrl,
  btcpayStoreId,
  setBtcpayStoreId,
  btcpayConfigured,
  nwcConfigured,
  bolt12Offer,
  setBolt12Offer,
}: Props) {
  const [saving, setSaving] = useState(false);
  // Write-only: the stored key is never returned, so this stays empty on load. A non-empty
  // value means the lawyer is (re)setting the key; empty means "leave the stored key as-is".
  const [btcpayApiKey, setBtcpayApiKey] = useState("");
  // Same write-only convention as btcpayApiKey.
  const [nwcConnection, setNwcConnection] = useState("");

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
        const trimmedKey = btcpayApiKey.trim();
        const trimmedNwc = nwcConnection.trim();
        await api.patch("/db_api/user/payment_settings", {
          lightning_contact: address,
          consultation_fee_sats: consultationFee ?? undefined,
          btcpay_url: btcpayUrl.trim() || undefined,
          btcpay_store_id: btcpayStoreId.trim() || undefined,
          btcpay_api_key: trimmedKey || undefined,
          nwc_connection: trimmedNwc || undefined,
          bolt12_offer: bolt12Offer.trim() || undefined,
        });
      }

      showAlert("Wallet settings saved!", "success");

      // Non-blocking LNURL/LUD-21 probe (lawyers only): warn — but never block — if the
      // saved lud16 won't resolve or lacks LUD-21 `verify`. Without verify, client
      // Lightning payments fall back to an on-chain invoice on the lawyer's OWN BTCPay
      // store instead — the platform never custodies funds either way, but that fallback
      // only works if the BTCPay Server section below is also filled in.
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
            const hasBtcpayStore = btcpayUrl.trim() && btcpayStoreId.trim() && (btcpayApiKey.trim() || btcpayConfigured);
            showAlert(
              hasBtcpayStore
                ? "Saved. Note: this Lightning address doesn't support instant confirmation (LUD-21), so client payments will fall back to an on-chain invoice on your BTCPay store instead."
                : "Saved. Warning: this Lightning address doesn't support instant confirmation (LUD-21), and you haven't configured a BTCPay store below — clients won't be able to pay you at all until you set one up.",
              "warning",
            );
          }
        } catch {
          // Best-effort only; a probe failure must never affect the save.
        }
      }

      // Non-blocking BTCPay probe (lawyers only): test-call the store the lawyer just
      // configured. We can only probe when the API key was entered this session (it's
      // write-only), so skip when the field is empty but a key is already stored.
      if (isLawyer && btcpayUrl.trim() && btcpayStoreId.trim() && btcpayApiKey.trim()) {
        try {
          const res = await fetch(`${PAYWALL_SERVER_URL}/probe-btcpay`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              btcpay_url: btcpayUrl.trim(),
              btcpay_store_id: btcpayStoreId.trim(),
              btcpay_api_key: btcpayApiKey.trim(),
            }),
          });
          const probe = await res.json();
          if (!probe.reachable) {
            showAlert(
              `Saved — but your BTCPay store couldn't be verified: ${probe.reason || "unreachable"}. On-chain client payments may fail until this is fixed.`,
              "warning",
            );
          }
        } catch {
          // Best-effort only; a probe failure must never affect the save.
        }
      }

      // Non-blocking NWC probe (lawyers only): only when a connection string was
      // entered this session (write-only, same reasoning as the BTCPay API key probe).
      if (isLawyer && nwcConnection.trim()) {
        try {
          const res = await fetch(`${PAYWALL_SERVER_URL}/probe-nwc`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ nwc_connection: nwcConnection.trim() }),
          });
          const probe = await res.json();
          if (!probe.reachable) {
            showAlert(
              `Saved — but your NWC connection couldn't be verified: ${probe.reason || "unreachable"}. Automatic Lightning confirmation via NWC may not work until this is fixed.`,
              "warning",
            );
          } else if (!probe.supports_lookup_invoice) {
            showAlert(
              "Saved. Warning: this NWC connection can't call lookup_invoice, so it can't be used to confirm payments. Grant a connection scoped to at least lookup_invoice.",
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
            ? "These wallets receive clients' booking payments — directly to you, never through MIL - Online. Lightning is used for instant payments when your wallet supports it; otherwise (and whenever a client pays on-chain directly) it settles as an on-chain invoice on your own BTCPay store. Set your consultation fee below."
            : "A Lightning address (lud16) lets others send you Bitcoin — e.g. tips or zaps. This is optional; leave it empty if you don't use Lightning."}
        </Typography>
      </Box>

      <Stack spacing={2.5}>
        <TextField
          label="Lightning address (lud16)"
          placeholder="you@walletofsatoshi.com"
          helperText="Self-hosted LNURL server? Paste the full URL instead, e.g. http://192.168.1.50/.well-known/lnurlp/username"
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
          <>
            <Divider sx={{ my: 1 }} />
            <Typography variant="caption"
              sx={{ fontWeight: 800, fontSize: 20, letterSpacing: 0.5, color: "text.primary", display: "block" }}>
              On-chain (BTCPay Server)
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
              When a client pays on-chain — either directly, or as the automatic fallback when
              your Lightning address doesn't support instant confirmation (LUD-21) — they're sent
              to your own BTCPay store's checkout and funds settle directly to you. Fill in all
              three fields to enable on-chain payments and the Lightning fallback; leave them
              empty to disable both.
            </Typography>

            <TextField
              label="BTCPay Server URL"
              placeholder="https://btcpay.yourfirm.com"
              value={btcpayUrl}
              onChange={(e) => setBtcpayUrl(e.target.value)}
              size="small"
              fullWidth
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <LinkIcon fontSize="small" color="warning" />
                    </InputAdornment>
                  ),
                },
              }}
            />

            <TextField
              label="Store ID"
              placeholder="e.g. FN7HP57pAw5rEZKpT8zD…"
              value={btcpayStoreId}
              onChange={(e) => setBtcpayStoreId(e.target.value)}
              size="small"
              fullWidth
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <StorefrontIcon fontSize="small" color="warning" />
                    </InputAdornment>
                  ),
                },
              }}
            />

            <TextField
              label="API key"
              type="password"
              value={btcpayApiKey}
              onChange={(e) => setBtcpayApiKey(e.target.value)}
              size="small"
              fullWidth
              placeholder={btcpayConfigured ? "•••••••• (key configured — leave blank to keep)" : "Greenfield API key"}
              helperText={
                btcpayConfigured
                  ? "A key is already stored. Enter a new key only to replace it; leave blank to keep the current one."
                  : "Needs the cancreateinvoice and canviewinvoices permissions. Stored encrypted; never shown again after saving."
              }
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <KeyIcon fontSize="small" color="warning" />
                    </InputAdornment>
                  ),
                },
              }}
            />
          </>
        )}

        {isLawyer && (
          <>
            <Divider sx={{ my: 1 }} />
            <Typography variant="caption"
              sx={{ fontWeight: 800, fontSize: 20, letterSpacing: 0.5, color: "text.primary", display: "block" }}>
              Nostr Wallet Connect (NWC)
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
              Optional. Lets MIL - Online confirm Lightning payments automatically even if your
              wallet doesn't support instant confirmation (LUD-21) — without needing a whole
              separate BTCPay store. Works with Alby Hub, Mutiny, Coinos, and other NWC-capable
              wallets. Grant a read-only connection scoped to <code>lookup_invoice</code> only —
              never share a connection that can also <code>pay_invoice</code>.
            </Typography>

            <TextField
              label="NWC connection string"
              type="password"
              value={nwcConnection}
              onChange={(e) => setNwcConnection(e.target.value)}
              size="small"
              fullWidth
              placeholder={nwcConfigured ? "•••••••• (connection configured — leave blank to keep)" : "nostr+walletconnect://..."}
              helperText={
                nwcConfigured
                  ? "A connection is already stored. Enter a new one only to replace it; leave blank to keep the current one."
                  : "Stored encrypted; never shown again after saving."
              }
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <HubIcon fontSize="small" color="warning" />
                    </InputAdornment>
                  ),
                },
              }}
            />

            <Divider sx={{ my: 1 }} />
            <Typography variant="caption"
              sx={{ fontWeight: 800, fontSize: 20, letterSpacing: 0.5, color: "text.primary", display: "block" }}>
              BOLT12 offer
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
              Optional. A reusable Lightning offer for wallets that support paying BOLT12
              directly, advertised alongside the invoice above as an alternate way to pay. This
              doesn't affect automatic payment confirmation — payments made via this offer still
              rely on NWC matching (if configured) or manual confirmation, since MIL - Online can't
              see the invoice your wallet generates for it.
            </Typography>

            <TextField
              label="BOLT12 offer"
              placeholder="lno1..."
              value={bolt12Offer}
              onChange={(e) => setBolt12Offer(e.target.value)}
              size="small"
              fullWidth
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
          </>
        )}

        {isLawyer && (
          <>
          <Divider sx={{ my: 3 }} />
            <Typography variant="caption"
          sx={{
              fontWeight: 800,
              fontSize: 20,
              letterSpacing: 0.5,
              color: "text.primary",
              display: "block",
            }}>Consultation Fee</Typography>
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
          </>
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
