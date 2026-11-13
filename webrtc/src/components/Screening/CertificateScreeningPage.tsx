// The client's page for asking a lawyer for pro bono help, with the list of requests already sent and how
// each was decided. A declined request from outside the Philippines can be sent again to another lawyer.
// This runs when the client opens pro bono and when they report "I don't know what happened to my
// request" or "how do I ask a different lawyer".

import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { isCountryMismatch } from "../Utils/countryChoice";
import { useLocation } from "react-router-dom";
import { useAppNavigate, useIsEmbedded } from "../../hooks/useAppNavigate";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  LinearProgress,
  Paper,
  Typography,
} from "@mui/material";
import ArrowBackOutlinedIcon from "@mui/icons-material/ArrowBackOutlined";
import { showAlert } from "../Utils/AlertContext";
import api, { extractApiError } from "../Utils/apiClient";
import { createScreeningSubmission, fetchLawyers, listScreeningSubmissions, uploadScreeningImage } from "./screeningApi";
import { convertToHex, fetchMetadata } from "../Utils/NostrUtilsGlobal";
import { displayNameFromMetadata } from "../Utils/npubDisplay";
import { usePageTitle } from "../Chat/unreadTitle";
import CountryChooser from "./CountryChooser";
import ProBonoRequestForm from "./ProBonoRequestForm";
import ProBonoSteps, { type ProBonoAnswers } from "./ProBonoSteps";
import { attyName, LawyerCard, LawyerPicker, lawyerLabel } from "./ProBonoLawyer";
import { InitialsAvatar } from "../Utils/LawyerPrimitives";
import { checkLocation, getAccountCountry } from "../Utils/accountCountry";
import { renderAnnexB, annexBFileName } from "./annexB";
import { downloadBlob } from "../Utils/downloadFile";
import { buildFormData, EMPTY_DECLARATION, type DeclarationDraft } from "./declarationForm";
import { FinishedView, type FinishedState } from "../Routes/EmbedFinished";
import { LeaveFormDialog, LeaveGuardContext, useLeaveGuard } from "../Utils/LeaveFormDialog";
import { LawyerOption, ScreeningSubmission, type ScreeningStatus } from "./types";

const STATUS: Record<ScreeningStatus, { label: string; color: "warning" | "success" | "error" }> = {
  pending: { label: "Waiting for the lawyer", color: "warning" },
  approved: { label: "Approved", color: "success" },
  rejected: { label: "Not approved", color: "error" },
};

/** What the client sees once a request is sent: the same screen in the app's sheet and on the web. */
function sentScreen(lawyer: LawyerOption | undefined, embedded: boolean): FinishedState {
  const name = attyName(lawyer);
  return {
    title: `Request sent to ${name}`,
    steps: [
      `${name.charAt(0).toUpperCase()}${name.slice(1)} reviews your request.`,
      "You get a notification with the answer.",
      "If it's approved, you choose a time and book with your pro bono code.",
    ],
    message: `Follow your request in ${embedded ? "Requests" : "Consultations"} until it's booked.`,
    notice: "Request sent.",
    next: "requests",
  };
}

/** Client page for asking a lawyer for pro bono help, and following the requests already sent. */
export default function CertificateScreeningPage() {
  const navigate = useAppNavigate();
  const embedded = useIsEmbedded();
  const location = useLocation();
  const [lawyerId, setLawyerId] = useState<string>(
    () => String((location.state as { lawyer?: { id: string | number } } | null)?.lawyer?.id ?? ""),
  );
  const [choosingLawyer, setChoosingLawyer] = useState(false);
  /** The declined request whose answers the form starts from ("Ask another lawyer"). */
  const [prefillFrom, setPrefillFrom] = useState<ScreeningSubmission | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<FinishedState | null>(null);
  const [loadingList, setLoadingList] = useState<boolean>(true);
  const [submissions, setSubmissions] = useState<ScreeningSubmission[]>([]);
  const [lawyers, setLawyers] = useState<LawyerOption[]>([]);
  const [loadingLawyers, setLoadingLawyers] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [profileName, setProfileName] = useState<string | null>(null);
  /** The account's country: undefined while loading, null when never chosen. */
  const [country, setCountry] = useState<string | null | undefined>(undefined);
  const [choosingCountry, setChoosingCountry] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [askLeave, setAskLeave] = useState<(() => void) | null>(null);
  usePageTitle("Request pro bono");
  useLeaveGuard(dirty);
  const inSheet = useContext(LeaveGuardContext) !== null;
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const holdingBack = useRef(false);

  // Outside the app's sheet (which guards its own back), browser Back would leave a full page
  // silently: BrowserRouter has no blocker, so hold one same-URL history entry and ask on pop.
  useEffect(() => {
    if (!dirty || inSheet) return;
    if (!holdingBack.current) {
      window.history.pushState(window.history.state, "");
      holdingBack.current = true;
    }
    const onPop = () => {
      if (!dirtyRef.current) return;
      window.history.pushState(window.history.state, "");
      setAskLeave(() => () => {
        holdingBack.current = false;
        window.history.go(-2);
      });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [dirty, inSheet]);

  // A browser tab closed or reloaded mid-form loses the answers just the same.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const leaveGuarded = (go: () => void) => (dirty ? setAskLeave(() => go) : go());
  const onDirtyChange = useCallback((d: boolean) => setDirty(d), []);

  const loadCountry = () =>
    getAccountCountry()
      .then(setCountry)
      .catch((err) => {
        console.error("[CertificateScreeningPage] failed to load country:", err);
        setCountry(null);
      });

  useEffect(() => {
    void loadCountry();
  }, []);

  // Prefills Full name. Best effort: the form works the same without it.
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const npub = (await api.get("/db_api/user")).data.user?.npub;
        const hex = npub ? convertToHex(npub) : null;
        const name = hex ? displayNameFromMetadata(await fetchMetadata(hex)) : null;
        if (mounted && name) setProfileName(name);
      } catch {
        // No name to offer; the client types it.
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const loadSubmissions = async () => {
    try {
      setLoadingList(true);
      const data = await listScreeningSubmissions("client");
      setSubmissions(data);
    } catch (err) {
      const message = extractApiError(err);
      showAlert(message, "danger");
      console.error("[CertificateScreeningPage] failed to load submissions:", err);
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    const loadAndEnrichLawyers = async () => {
      try {
        // Phase A: Fetch and display raw lawyer data immediately
        const data = await fetchLawyers();
        setLawyers(data);
        setLoadingLawyers(false);

        // Phase B: resolve display names through the shared cached reader.
        //
        // This used to open its own SimplePool against nine hardcoded relays. Two problems
        // with that: the list had no overlap guarantee with the relays the app actually
        // publishes to, which is the documented cause of "profile updated but didn't show";
        // and it bypassed the profile cache, so every visit paid a fresh relay round trip and
        // showed raw npubs until it landed.
        //
        // `fetchMetadata` uses the user's configured relays and caches per pubkey, so a name
        // resolved anywhere in the app — dashboard, booking, chat — is already here. Still
        // per-lawyer and progressive, so one slow profile never holds up the rest.
        await Promise.all(
          data.map(async (lawyer) => {
            const hex = convertToHex(lawyer.npub);
            if (!hex) return;
            try {
              const meta = await fetchMetadata(hex);
              const resolved = displayNameFromMetadata(meta);
              if (!resolved && !meta?.picture) return;
              setLawyers((prev) =>
                prev.map((l) =>
                  l.id === lawyer.id
                    ? { ...l, name: resolved ?? l.name, picture: meta?.picture || l.picture }
                    : l,
                ),
              );
            } catch {
              // Leave the npub fallback in place; one unreachable profile is not an error.
            }
          }),
        );
      } catch (err) {
        console.error("[CertificateScreeningPage] failed to load lawyers:", err);
        setLoadingLawyers(false);
      }
    };

    loadAndEnrichLawyers();
  }, []);

  useEffect(() => {
    loadSubmissions();
    const interval = window.setInterval(() => {
      void loadSubmissions();
    }, 30000);

    return () => window.clearInterval(interval);
  }, []);

  /**
   * The declaration as the paper instrument, pre-filled from what was submitted.
   *
   * §6 is a signature and §7 a notary's jurat — neither can be executed in a web form. Rather
   * than deciding whether an in-app declaration stands in for the notarised one, this hands
   * back the form already filled, so whatever notarisation turns out to be required can still
   * happen to it. Only the signing is left in pen.
   *
   * `EMPTY_DECLARATION` as the base so a submission made before a field existed still renders
   * every row, as a blank rather than as a gap.
   */
  const downloadDeclaration = async (formData: unknown) => {
    const draft = { ...EMPTY_DECLARATION, ...(formData as Partial<DeclarationDraft> ?? {}) };
    // Loaded on demand: pdfDocument is the only module that pulls in jspdf, which is ESM and
    // large, and this page must not carry it just to render a list.
    const { createPdfDoc, pdfToBlob } = await import("../Utils/pdfDocument");
    const doc = renderAnnexB(createPdfDoc(), draft);
    downloadBlob(pdfToBlob(doc), annexBFileName(draft.full_name));
  };

  const chosenLawyer = lawyers.find((l) => String(l.id) === lawyerId);

  const finishSent = (created: ScreeningSubmission) => {
    setSubmissions((prev) => [created, ...prev]);
    setDirty(false);
    dirtyRef.current = false;
    // Give back the held entry, so Back from the success screen leaves in one press. Not before
    // the embed's navigate below: the async pop would land after it and undo it.
    if (holdingBack.current && !embedded) {
      holdingBack.current = false;
      window.history.back();
    }
    const screen = sentScreen(chosenLawyer, embedded);
    // The phone app's sheet has its own Done page, which closes the sheet with a short notice.
    if (embedded) navigate("/booking-done", { state: screen });
    else setSent(screen);
  };

  const countryChanged = () => {
    void loadCountry();
    showAlert("Your country was changed elsewhere, so this form was updated to match it. Please check it and send again.", "warning");
  };

  const sendPhilippines = async ({ declaration, certificate, signedCopy }: ProBonoAnswers) => {
    try {
      setSending(true);
      setError(null);
      const certificateKey = await uploadScreeningImage(certificate);
      // Uploaded only if they have one: the signed copy legitimately lags the application by
      // however long printing, signing and notarising takes.
      const signedKey = signedCopy ? await uploadScreeningImage(signedCopy) : undefined;
      const created = await createScreeningSubmission({
        lawyer_id: Number(lawyerId),
        certificate_key: certificateKey,
        form_data: buildFormData(declaration, signedKey),
        signed_declaration_key: signedKey,
        location_check: await checkLocation(),
      });
      finishSent(created);
    } catch (err) {
      const message = extractApiError(err);
      // The country changed elsewhere since this page loaded: show the form it now needs.
      if (isCountryMismatch(message)) return countryChanged();
      setError(message);
      showAlert(message, "danger");
      console.error("[CertificateScreeningPage] failed to submit screening request:", err);
    } finally {
      setSending(false);
    }
  };

  const pendingCount = submissions.filter((submission) => submission.status === "pending").length;
  const showPicker = choosingLawyer || !chosenLawyer;
  const lawyerCard = chosenLawyer && (
    <LawyerCard lawyer={chosenLawyer} onChange={() => setChoosingLawyer(true)} disabled={sending} />
  );

  const form = () => {
    if (country === undefined || (lawyerId && loadingLawyers)) {
      return (
        <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}>
          <CircularProgress size={28} />
        </Box>
      );
    }
    if (country === null || choosingCountry) {
      return (
        <CountryChooser
          initial={country}
          onChosen={(chosen) => {
            setCountry(chosen);
            setChoosingCountry(false);
          }}
        />
      );
    }
    if (sent) {
      return <FinishedView {...sent} doneLabel="Go to Consultations" onDone={() => navigate("/consultations")} />;
    }
    return (
      <>
        {showPicker && (
          <LawyerPicker
            lawyers={lawyers}
            loading={loadingLawyers}
            initialId={lawyerId}
            onChosen={(id) => {
              setLawyerId(id);
              setChoosingLawyer(false);
            }}
          />
        )}
        {/* Hidden rather than unmounted while choosing another lawyer, so no answer is lost. */}
        {chosenLawyer && (
          <Box sx={{ display: showPicker ? "none" : "block" }}>
            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
            {country !== "PH" ? (
              <ProBonoRequestForm
                // A new key per declined request: the form keeps its own draft, so it must restart.
                key={prefillFrom?.id ?? "new"}
                prefillReason={prefillFrom?.reason ?? null}
                country={country}
                lawyerId={chosenLawyer.id}
                lawyerCard={lawyerCard}
                embedded={embedded}
                onChangeCountry={() => setChoosingCountry(true)}
                onSubmitted={finishSent}
                onCountryMismatch={() => void loadCountry()}
                onDirtyChange={onDirtyChange}
              />
            ) : (
              <ProBonoSteps
                lawyerCard={lawyerCard}
                profileName={profileName}
                sending={sending}
                embedded={embedded}
                onSend={(answers) => void sendPhilippines(answers)}
                onLeave={() => leaveGuarded(() => (embedded ? navigate(-1) : navigate("/home")))}
                onDownloadDeclaration={(formData) => void downloadDeclaration(formData)}
                onDirtyChange={onDirtyChange}
              />
            )}
          </Box>
        )}
      </>
    );
  };

  return (
    <Box sx={{ maxWidth: 1100, mx: "auto", px: { xs: 2, md: 4 }, py: embedded ? 2 : 5 }}>

      {/* Back button + page header; in the embed the sheet around this page has both. */}
      {!embedded && <>
      <Button
        variant="text"
        size="small"
        startIcon={<ArrowBackOutlinedIcon />}
        onClick={() => leaveGuarded(() => navigate("/home"))}
        sx={{ mb: 1.5, textTransform: "none", fontWeight: 600, pl: 0, "&:hover": { bgcolor: "action.hover" } }}
      >
        Back to Home
      </Button>
      <Typography variant="h5" sx={{ fontWeight: 700, mb: 0.5, color: "text.primary" }}>
        Request pro bono
      </Typography>
      </>}
      {!sent && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: embedded ? 2 : 4 }}>
          {country && country !== "PH"
            ? "Ask a lawyer to help you for free. Tell them why you are asking, and they grant or decline it."
            : "Ask a lawyer to help you for free. Have a photo of your barangay Certificate of Indigency ready."}
          {country === "PH" && !choosingCountry && (
            <Button size="small" onClick={() => setChoosingCountry(true)} sx={{ textTransform: "none", ml: 1 }}>
              Not in the Philippines?
            </Button>
          )}
        </Typography>
      )}

      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "1fr", lg: "7fr 5fr" },
          gap: 3,
          alignItems: "start",
        }}
      >
        <Card elevation={0} sx={{ border: "1px solid", borderColor: "divider", borderRadius: 2, overflow: "visible" }}>
          <CardContent sx={{ p: { xs: 2, sm: 3 } }}>{form()}</CardContent>
        </Card>

        <Card
          elevation={0}
          sx={{ border: "1px solid", borderColor: "divider", borderRadius: 2 }}
        >
          <CardContent sx={{ p: 3 }}>
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                mb: 2,
              }}
            >
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                Your requests
              </Typography>
              {pendingCount > 0 && (
                <Chip
                  label={`${pendingCount} waiting`}
                  color="warning"
                  size="small"
                  sx={{ fontWeight: 600 }}
                />
              )}
            </Box>

            {loadingList && submissions.length === 0 ? (
              <Box>
                <LinearProgress sx={{ mb: 1, borderRadius: 1 }} />
                <Typography variant="caption" color="text.secondary">
                  Loading your requests…
                </Typography>
              </Box>
            ) : submissions.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                No requests yet. Requests you send appear here with the lawyer's answer.
              </Typography>
            ) : (
              <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
                {submissions.map((submission) => {
                  const lawyer = lawyers.find((l) => l.id === submission.lawyer_id);
                  const status = STATUS[submission.status] ?? STATUS.pending;
                  return (
                    <Paper
                      key={submission.id}
                      variant="outlined"
                      sx={{ p: 1.5, borderRadius: 1.5, display: "grid", gap: 1 }}
                    >
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1.25 }}>
                        <InitialsAvatar name={lawyer ? lawyerLabel(lawyer) : "?"} size={32} src={lawyer?.picture} />
                        <Typography variant="body2" sx={{ fontWeight: 600, flex: 1, minWidth: 0 }} noWrap>
                          {lawyer ? attyName(lawyer) : "A lawyer"}
                        </Typography>
                        <Chip label={status.label} color={status.color} size="small" sx={{ fontWeight: 600 }} />
                      </Box>
                      <Typography variant="caption" color="text.secondary">
                        Sent {new Date(submission.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                      </Typography>

                      {submission.reviewer_notes && (
                        <Alert severity="info" sx={{ py: 0.5, borderRadius: 1 }}>
                          <Typography variant="body2">Lawyer's note: {submission.reviewer_notes}</Typography>
                        </Alert>
                      )}

                      {submission.status === "rejected" && submission.reason && country !== "PH" && (
                        <Box>
                          <Button
                            size="small"
                            variant="outlined"
                            onClick={() => {
                              setPrefillFrom(submission);
                              setSent(null);
                              setChoosingLawyer(true);
                            }}
                            sx={{ textTransform: "none", minHeight: 44 }}
                          >
                            Ask another lawyer
                          </Button>
                        </Box>
                      )}

                      {submission.form_data != null && (
                        <Box>
                          <Button
                            size="small"
                            variant="outlined"
                            onClick={() => void downloadDeclaration(submission.form_data)}
                            aria-label={`Download the declaration you sent to ${lawyer ? attyName(lawyer) : "the lawyer"} to sign`}
                            sx={{ textTransform: "none", minHeight: 36 }}
                          >
                            Download to sign
                          </Button>
                        </Box>
                      )}
                    </Paper>
                  );
                })}
              </Box>
            )}
          </CardContent>
        </Card>
      </Box>

      <LeaveFormDialog
        open={askLeave !== null}
        onStay={() => setAskLeave(null)}
        onLeave={() => {
          const go = askLeave;
          setAskLeave(null);
          setDirty(false);
          dirtyRef.current = false;
          go?.();
        }}
      />
    </Box>
  );
}
