// The Account tab of Profile: photo, banner, name, bio, address, country and, for lawyers, practice
// areas and year admitted, all saved by one Update Profile button. This runs when the user edits and
// saves their profile. They would report "Error updating profile!", a country that will not stay
// picked, changes gone after reload, or being stuck on "Saving your changes".
import { useState, useRef, useEffect, ChangeEvent, FormEvent } from "react";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import CheckIcon from "@mui/icons-material/Check";
import { useNavigate } from "react-router-dom";
import {
  Box,
  Typography,
  TextField,
  Button,
  Avatar,
  Stack,
  IconButton,
  Autocomplete,
  Chip,
} from "@mui/material";
import { getAccountCountry, setAccountCountry } from "../../Utils/accountCountry";
import { COUNTRIES, type CountryOption } from "../../Utils/countries";
import SaveProgress from "./SaveProgress";
import { planSaveSteps, type SaveStep, type SaveStepId } from "./saveSteps";
import axios from "axios";
import api, { extractApiError } from "../../Utils/apiClient";
import { API_URL } from "../../../config/api";
import { publishMetadata } from "../../Utils/NostrUtilsMan";
import { publishMetadataExtension } from "../../Utils/NostrUtilsExt";
import { uploadMedia } from "../../Utils/mediaUpload";
import { getNamespacedAccountInfo, clearNamespacedAccountInfo } from "../../Utils/AuthContext";
import { useLoginState, useOwnPictureState, useTokenState } from "../../States/AuthStates";
import { useNostrState } from "../../States/NostrStates";
import { showAlert } from "../../Utils/AlertContext";
import { clearChatCache } from "../../Utils/chatCache";
import { clearMlsStateCache } from "../../Utils/mlsStateCache";
import { clearLastReadCache } from "../../Utils/chatLastRead";
import { resetSharedMlsEngine, retireThisDevice } from "../../Utils/mlsEngineShared";
import { currentChatSigner, resetChatSigner } from "../../Utils/chatSignerAccount";
import { prepareChatForLogout } from "../../Chat/chatTabLock";
import { resetIceServers } from "../../Utils/iceServers";
import { usePracticeAreas } from "../../Utils/practiceAreas";
import { practicingSinceError } from "../../Utils/practicingSince";
import { confirmLogoutClearsChat } from "../../Chat/chatLogoutGuard";

interface Props {
  name: string;
  setName: (v: string) => void;
  picture: string | null;
  setPicture: (v: string | null) => void;
  preview: string | null;
  setPreview: (v: string | null) => void;
  banner: string | null;
  setBanner: (v: string | null) => void;
  bannerPreview: string | null;
  setBannerPreview: (v: string | null) => void;
  /** Read-only here: kept so saving the profile doesn't wipe lud16 (edited in the Lightning tab). */
  lnUrl: string;
  bio: string;
  setBio: (v: string) => void;
  address: string;
  setAddress: (v: string) => void;
  /** Read-only here: set at signup or via the affidavit form, not editable in this tab. Included in publish calls so saving the profile doesn't wipe it. */
  country: string;
  npub: string;
  isLawyer: boolean;
  practiceAreas: string[];
  setPracticeAreas: (v: string[]) => void;
  /** Year admitted to the bar, as typed; empty means not set. Lawyers only. */
  practicingSince: string;
  setPracticingSince: (v: string) => void;
  /** True while the lawyer hasn't been approved yet (pending/rejected/needs verification). */
  isUnverifiedLawyer?: boolean;
}

const defaultProfilePic = "https://i.pinimg.com/736x/90/05/ef/9005ef6f70bb2a49db4c7c60e0185d3e.jpg";
const defaultBannerPic = "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTK1t1LCBqSBTxyrVY0xy_7fXXi9Sn1GdaSJQ&s";

/** Account settings tab: image uploads + profile text fields. */
export default function AccountSettings({
  name,
  setName,
  picture,
  setPicture,
  preview,
  setPreview,
  banner,
  setBanner,
  bannerPreview,
  setBannerPreview,
  bio,
  setBio,
  lnUrl,
  address,
  setAddress,
  country,
  npub,
  isLawyer,
  practiceAreas,
  setPracticeAreas,
  practicingSince,
  setPracticingSince,
  isUnverifiedLawyer,
}: Props) {
  const navigate = useNavigate();
  const { serverType } = useNostrState();
  const { areas: areaOptions } = usePracticeAreas();
  const [file, setFile] = useState<File | null>(null);
  /* The account's country (users.country), which Pro Bono uses. The profile's own "country" above is
     a separate name saved at sign-up, and showing it here once disagreed with what Pro Bono used.
     It is saved by Update Profile: a separate Continue button for it was missed, and picks were lost. */
  const [savedCountry, setSavedCountry] = useState<string | null | undefined>(undefined);
  const [countryChoice, setCountryChoice] = useState<string | null>(null);
  useEffect(() => {
    getAccountCountry()
      .catch(() => null)
      .then((loaded) => {
        setSavedCountry(loaded);
        setCountryChoice(loaded);
      });
  }, []);
  const [bannerFile, setBannerFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<{ steps: SaveStep[]; current: number } | null>(null);
  const savingRef = useRef(false);
  const closeProgressTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(closeProgressTimer.current), []);
  const yearError = isLawyer ? practicingSinceError(practicingSince, new Date().getFullYear()) : null;
  const [npubCopied, setNpubCopied] = useState(false);

  const copyNpub = () => {
    navigator.clipboard.writeText(npub);
    setNpubCopied(true);
    setTimeout(() => setNpubCopied(false), 1500);
  };

  /** Calls logout API and navigates to /admin. Same logic as AdminMain.tsx's onLogout. */
  const onLogout = async () => {
    if (!(await confirmLogoutClearsChat())) return;
    // The tab with chat saves its keys and stops before they're cleared below.
    await prepareChatForLogout();
    const loggedOutNpub = useTokenState.getState().npub;
    const chatSigner = currentChatSigner();
    if (loggedOutNpub && chatSigner) await retireThisDevice(loggedOutNpub, chatSigner);
    try {
      await api.post(`/api/logout`, {}, { withCredentials: true });
    } catch (error) {
      console.error("Logout failed:", error);
    } finally {
      useLoginState.getState().clearFormData();
      useTokenState.getState().clearAccessToken();
      useTokenState.getState().setAuthContext(null);
      clearNamespacedAccountInfo("lawyer");
      localStorage.removeItem("accountInfo");
      if (loggedOutNpub) void clearChatCache(loggedOutNpub);
      if (loggedOutNpub) void clearMlsStateCache(loggedOutNpub);
      if (loggedOutNpub) void clearLastReadCache(loggedOutNpub);
      resetSharedMlsEngine();
      resetChatSigner();
      resetIceServers();
      navigate("/admin");
    }
  };

  const profileInputRef = useRef<HTMLInputElement>(null);
  const bannerInputRef = useRef<HTMLInputElement>(null);

  const handleImageChange = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) {
      setFile(f);
      setPreview(URL.createObjectURL(f));
    }
  };

  const handleBannerChange = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) {
      setBannerFile(f);
      setBannerPreview(URL.createObjectURL(f));
    }
  };

  const uploadS3 = async (file: File) => {
    const res = await api.post(`/api/upload`, { file_type: file.type });
    const { upload_url, file_url } = res.data;
    await axios.put(upload_url, file, { headers: { "Content-Type": file.type } });
    return file_url;
  };

  /** Uploads profile/banner (S3 or Blossom), then publishes kind-0 metadata. */
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    // A ref, not the progress state: two quick presses both run before React re-renders.
    if (savingRef.current) return;
    // Before any upload or publish: a half-typed year must not save the profile and wipe the stored year.
    if (yearError) {
      showAlert(yearError, "danger");
      return;
    }
    const countryChanged = Boolean(countryChoice && countryChoice !== savedCountry);
    savingRef.current = true;
    setProgress({
      steps: planSaveSteps({ countryChanged, photo: Boolean(file), banner: Boolean(bannerFile), address: Boolean(address), isLawyer }),
      current: 0,
    });
    const reach = (id: SaveStepId) =>
      setProgress((p) => p && { ...p, current: p.steps.findIndex((s) => s.id === id) });
    let succeeded = false;
    try {
      // Before the relay publish, the step that fails more often: a publish error then still keeps the country.
      if (countryChanged && countryChoice) {
        reach("country");
        try {
          setSavedCountry(await setAccountCountry(countryChoice));
        } catch (countryErr) {
          showAlert(`Your country could not be saved: ${extractApiError(countryErr)}`, "danger");
          return;
        }
      }

      let uploadedUrl = picture;
      let uploadedBanner = banner;

      const accountInfo = getNamespacedAccountInfo() as { signerType?: string; nsec?: string };
      const signerType = accountInfo.signerType;

      if (file) {
        reach("photo");
        uploadedUrl = serverType === "s3" ? await uploadS3(file) : await uploadMedia(file);
      }

      if (bannerFile) {
        reach("banner");
        uploadedBanner = serverType === "s3" ? await uploadS3(bannerFile) : await uploadMedia(bannerFile);
      }

      const practicingSinceYear = isLawyer && practicingSince.trim() ? Number(practicingSince.trim()) : undefined;

      let geocode;
      if (address) {
        reach("address");
        geocode = await axios.post(`${API_URL}/api/geocode`, { address }).catch((geocodeErr) => {
          // Geocoding is best-effort enrichment for "Lawyers near you" distance sorting
          // only — it must never block the rest of the profile from saving, so failures
          // are swallowed here rather than propagating into the outer try/catch below.
          console.warn("[AccountSettings] geocoding address failed, continuing without geohash:", geocodeErr);
          return null;
        });
        if (!geocode?.data?.geohash) {
          setProgress((p) => p && { ...p, steps: p.steps.map((s) => (s.id === "address" ? { ...s, missed: true } : s)) });
        }
      } else {
        geocode = null;
      }

      reach("profile");
      if (signerType === "nip-07") {
        await publishMetadataExtension({
          displayName: name,
          bio,
          lnUrl,
          profilePicture: uploadedUrl || undefined,
          banner: uploadedBanner || undefined,
          address,
          country: country || undefined,
          geohash: geocode?.data.geohash,
          label: geocode?.data.label,
          specialization: isLawyer ? practiceAreas : undefined,
          practicingSince: practicingSinceYear,
        });
      } else {
        if (!accountInfo.nsec) {
          // Local-key signing with no key stored: nothing can be signed, and silently
          // continuing would report a successful save that never reached a relay.
          showAlert("No signing key found for this account. Please log in again.", "danger");
          return;
        }
        await publishMetadata(accountInfo.nsec, {
          displayName: name,
          bio,
          lnUrl,
          profilePicture: uploadedUrl || undefined,
          banner: uploadedBanner || undefined,
          address,
          country: country || undefined,
          geohash: geocode?.data.geohash,
          label: geocode?.data.label,
          specialization: isLawyer ? practiceAreas : undefined,
          practicingSince: practicingSinceYear,
        });
      }

      if (isLawyer) reach("lawyerCard");
      // Stored as the directory's fallback name when relays are down; the kind-0 publish above
      // is already done, so a failure here must not fail the save.
      if (isLawyer && name.trim()) {
        try {
          await api.put("/api/profile/display_name", { display_name: name });
        } catch (nameErr) {
          console.warn("[AccountSettings] could not store display name:", extractApiError(nameErr));
        }
      }

      // Mirrors the geohash and year into the DB for the Lawyers list; the kind-0 publish above is
      // already done, so a failure here must not fail the save. No geohash is sent when geocoding
      // failed, so the stored one survives; a blank address clears it.
      if (isLawyer) {
        const details: { geohash?: string; practicing_since: number | null } = {
          practicing_since: practicingSinceYear ?? null,
        };
        if (!address.trim()) details.geohash = "";
        else if (geocode?.data.geohash) details.geohash = geocode.data.geohash;
        try {
          await api.put("/api/profile/practice_details", details);
        } catch (detailsErr) {
          console.warn("[AccountSettings] could not store location and years of practice:", extractApiError(detailsErr));
        }
      }

      // Lawyers additionally persist practice areas to the DB — GET /db_api/lawyers
      // sources `specialization` from Postgres, not Nostr, so this is required (not
      // just the kind-0 publish above).
      if (isLawyer) {
        await api.put("/db_api/user/practice_areas", { practice_areas: practiceAreas });
      }

      showAlert("Profile updated!", "success");
      setPicture(uploadedUrl || null);
      useOwnPictureState.getState().setPicture(uploadedUrl || null);
      setBanner(uploadedBanner || null);
      succeeded = true;
      setProgress((p) => p && { ...p, current: p.steps.length });
      // "All saved" stays a moment so the last tick is seen; the toast is already showing.
      closeProgressTimer.current = setTimeout(() => {
        savingRef.current = false;
        setProgress(null);
      }, 700);
    } catch (err) {
      console.error(err);
      showAlert("Error updating profile!", "danger");
    } finally {
      // Every early return and error lands here, so none can leave the form locked.
      if (!succeeded) {
        savingRef.current = false;
        setProgress(null);
      }
    }
  };

  return (
    <Box component="form" onSubmit={handleSubmit} aria-busy={Boolean(progress)} sx={{ position: "relative" }}>
      {progress && <SaveProgress steps={progress.steps} current={progress.current} />}
      <Stack spacing={3}>
        {/* Image editors */}
        <Box sx={{ display: "flex", gap: 3, flexWrap: "wrap" }}>
          {/* Profile picture */}
          <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 1 }}>
            <Typography
              variant="caption"
              sx={{ fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5, color: "text.secondary" }}
            >
              Profile Photo
            </Typography>
            <Avatar
              src={preview || picture || defaultProfilePic}
              sx={{ width: 72, height: 72, border: "2px solid", borderColor: "primary.main" }}
            />
            <input ref={profileInputRef} type="file" accept="image/*" hidden onChange={handleImageChange} />
            <Button
              size="small"
              variant="outlined"
              onClick={() => profileInputRef.current?.click()}
              sx={{ textTransform: "none", fontSize: "0.75rem" }}
            >
              Change
            </Button>
          </Box>

          {/* Banner */}
          <Box sx={{ flex: 1, minWidth: 200, display: "flex", flexDirection: "column", gap: 1 }}>
            <Typography
              variant="caption"
              sx={{ fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5, color: "text.secondary" }}
            >
              Banner
            </Typography>
            <Box
              component="img"
              src={bannerPreview || banner || defaultBannerPic}
              sx={{
                width: "100%",
                height: 72,
                objectFit: "cover",
                borderRadius: 1,
                border: "1px solid",
                borderColor: "divider",
              }}
            />
            <input ref={bannerInputRef} type="file" accept="image/*" hidden onChange={handleBannerChange} />
            <Button
              size="small"
              variant="outlined"
              onClick={() => bannerInputRef.current?.click()}
              sx={{ textTransform: "none", fontSize: "0.75rem", alignSelf: "flex-start" }}
            >
              Change Banner
            </Button>
          </Box>
        </Box>

        {/* Text fields */}
        <TextField
          label="Username"
          value={name}
          onChange={(e) => setName(e.target.value)}
          fullWidth
          size="small"
        />
        <TextField
          label="About Me"
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          fullWidth
          size="small"
          multiline
          rows={3}
        />
        <TextField
          label="Address"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          fullWidth
          size="small"
        />
        {/* Not clearable: the server cannot unset a country, so an emptied field would come back on reload. */}
        <Autocomplete<CountryOption, false, boolean>
          options={COUNTRIES}
          value={COUNTRIES.find((c) => c.code === countryChoice) ?? null}
          onChange={(_, option) => setCountryChoice(option?.code ?? null)}
          getOptionLabel={(c) => `${c.flag} ${c.label}`}
          isOptionEqualToValue={(a, b) => a.code === b.code}
          disableClearable={Boolean(countryChoice)}
          disabled={savedCountry === undefined}
          renderInput={(params) => (
            <TextField
              {...params}
              label="Country"
              size="small"
              placeholder={savedCountry === undefined ? "Loading…" : "Choose your country"}
              helperText="Where you are based. It decides what a Pro Bono request asks for."
            />
          )}
        />
        {isLawyer && (
          <Autocomplete
            multiple
            options={areaOptions}
            value={practiceAreas}
            onChange={(_, v) => setPracticeAreas(v)}
            renderValue={(value, getItemProps) =>
              value.map((option, index) => {
                const { key, ...itemProps } = getItemProps({ index });
                return <Chip label={option} size="small" key={key} {...itemProps} />;
              })
            }
            renderInput={(params) => (
              <TextField {...params} label="Practice Areas" size="small" />
            )}
          />
        )}
        {isLawyer && (
          <TextField
            label="Year admitted to the bar (optional)"
            value={practicingSince}
            onChange={(e) => setPracticingSince(e.target.value.replace(/\D/g, "").slice(0, 4))}
            fullWidth
            size="small"
            slotProps={{ htmlInput: { inputMode: "numeric" } }}
            error={Boolean(yearError)}
            helperText={yearError ?? "Shown on your lawyer card as years in practice."}
          />
        )}
        {/* Public key (npub) — read-only identity, copyable */}
        <Box>
          <Typography
            variant="caption"
            sx={{
              fontWeight: 600,
              textTransform: "uppercase",
              letterSpacing: 0.5,
              color: "text.secondary",
              display: "block",
              mb: 1,
            }}
          >
            Public Key (npub)
          </Typography>
          <Box sx={{ display: "flex", gap: 1, alignItems: "center" }}>
            <TextField
              value={npub}
              fullWidth
              size="small"
              slotProps={{
                input: {
                  readOnly: true,
                  style: { fontFamily: "monospace", fontSize: "0.78rem" },
                },
              }}
            />
            <IconButton
              onClick={copyNpub}
              size="small"
              sx={{
                border: "1px solid",
                borderColor: npubCopied ? "success.main" : "divider",
                borderRadius: 1,
                px: 1.5,
                flexShrink: 0,
                color: npubCopied ? "success.main" : "text.secondary",
                transition: "color 200ms, border-color 200ms",
              }}
            >
              {npubCopied ? <CheckIcon fontSize="small" /> : <ContentCopyIcon fontSize="small" />}
            </IconButton>
          </Box>
        </Box>

        <Button
          type="submit"
          variant="contained"
          size="large"
          fullWidth
          disabled={Boolean(progress)}
          sx={{ textTransform: "none", fontWeight: 600 }}
        >
          Update Profile
        </Button>

        {isUnverifiedLawyer && (
          <Button
            variant="outlined"
            color="error"
            size="large"
            fullWidth
            onClick={onLogout}
            sx={{ textTransform: "none", fontWeight: 600 }}
          >
            Logout
          </Button>
        )}
      </Stack>
    </Box>
  );
}
