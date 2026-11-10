// Lets a client pay for a consultation with a pro bono code or with Bitcoin, by QR code or
// checkout. When it fails, the client sees an error instead of the QR, or the slot isn't
// booked after paying. This runs when the user picks a time and continues to payment.
import { useState, useEffect, useRef } from "react";
import axios from "axios";
import {
	Dialog, DialogTitle, DialogContent, IconButton, Box, Typography, Card,
	Button, Stack, Alert, AlertTitle, TextField, Checkbox,
	FormControlLabel, CircularProgress, LinearProgress, Divider,
	useMediaQuery, useTheme,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import EventBusyIcon from "@mui/icons-material/EventBusy";
import BoltIcon from "@mui/icons-material/Bolt";
import CurrencyBitcoinIcon from "@mui/icons-material/CurrencyBitcoin";
import VolunteerActivismIcon from "@mui/icons-material/VolunteerActivism";
// PAYMENT_GATE
import {
	PAYMENTS_ENABLED, PAYMENTS_DISABLED_TITLE, PAYMENTS_DISABLED_BODY, NO_BOOKING_ROUTE_BODY,
} from "./paymentsGate";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import ErrorIcon from "@mui/icons-material/Error";
import api, { extractApiError } from "../../Utils/apiClient";
import { paywallFetch } from "../../Utils/paywallClient";
import { isProBonoCodeFormat } from "../../Utils/proBonoCode";
import { PendingPayment, persistPendingPayment, updatePendingPayment, clearPendingPayment, isLightningResumable, type PaymentMethod } from "./pendingPayment";
import LightningPaymentModal, { type LightningInvoiceResponse } from "./LightningPaymentModal";
import PaymentReturnView from "./PaymentReturnView";
import PhoneMethodChoice from "./PhoneMethodChoice";


interface PaymentModalProps {
	isOpen: boolean;
	onClose: () => void;
    onStepChange?: (step: PaymentStep) => void; //track changes in step
    onSlotReleased?: () => void;
	lawyerId: string;
	lawyerNpub?: string | null; //NEW: persisted so the return page can message the lawyer
	/** Whether this lawyer holds an active verification badge. Unbadged lawyers
	 *  cannot distribute pro bono codes server-side, so the "Pro Bono Code"
	 *  payment method is hidden entirely when false. Defaults to false (fail
	 *  closed) for callers that haven't been updated to pass it. */
	lawyerBadged?: boolean;
	selectedDate: Date | null;
	timeSlotDisplay: string;
	slotStartTime: Date | null;
	slotEndTime: Date | null;
    resume?: PendingPayment | null;
	onPaymentSuccess?: () => Promise<void>;
	/** Render inline as page content instead of a Dialog. The booking page shows
	 *  payment as its own steps (matching its schedule step) rather than an overlay;
	 *  the legacy calendar keeps the dialog. Same flow either way — only the shell
	 *  differs, so there is still one payment implementation. */
	embedded?: boolean;
	/** Phone (/app) layout of the method choice: radio cards, a Change action and a pinned
	 *  main button. Also keeps the choice up when payments are off, so the paid route shows
	 *  as disabled instead of the step being skipped. */
	phoneChoice?: boolean;
	/** The "Request pro bono" route of the phone choice; the host page owns where it goes. */
	onRequestProBono?: () => void;
	/**
	 * A pro-bono code to redeem without asking. Set when the client arrived from their
	 * "pro bono approved" notification, which already carries the code the approval reserved
	 * for them — so the payment-method choice and the code input are both skipped and the
	 * booking completes on its own.
	 *
	 * Deliberately runs the same `validateMonthlyProBonoCode` path a typed code takes, rather
	 * than a second copy of the paywall sequence. A rejection falls back to `probono-entry`
	 * with the code filled in and the server's reason shown, which is also what covers a stale
	 * notification.
	 */
	autoProBonoCode?: string | null;
	/**
	 * The paywall refused the code at the moment of redeeming it (spent in another tab, say).
	 * The parent drops its handed-over code so a remount does not try the spent one again.
	 */
	onProBonoCodeRefused?: () => void;
}

interface GenerateResponse {
	id: number;
	checkout_url: string;
	/** "static" when the paywall runs ONCHAIN_PAYMENT_MODE=static: pay the lawyer's own address
	 * the exact amount below, inline, instead of opening a BTCPay checkout. */
	mode?: "static";
	address?: string;
	amount_sats?: number;
	fee_sats?: number;
	amount_btc?: string;
	bip21?: string;
	qr_svg?: string;
	expires_at?: string;
}

// Progress bars in the on-chain views: thicker than MUI's 4 px default, with rounded ends.
// The QR keeps dark ink on white in both modes: many wallet cameras cannot read an inverted
// (light-on-dark) code. Light theme's text.primary and background.paper, fixed on purpose.
const QR_INK = "#102D37";
const QR_PAPER = "#FFFFFF";

const THICK_BAR = { height: 10, borderRadius: 999, "& .MuiLinearProgress-bar": { borderRadius: 999 } } as const;

/** What the inline static-address view shows. */
interface OnchainStaticInfo {
	address: string;
	amountSats: number;
	/** The lawyer's full fee; null when the paywall didn't send it. */
	feeSats: number | null;
	amountBtc: string;
	bip21: string;
	qrSvg: string;
	expiresAt: string;
}


// REMOVED: InvoiceResponse - handled in BTCPay Server or the repurposed LightningPaymentModal

// REMOVED: Pending-invoice persistence


// REMOVED: VerifyResponse — no longer needed, BTCPay confirms automatically
// REMOVED: ValidateProBonoResponse - redundant with ValidateMonthlyProbonoResponse

interface ValidateMonthlyProBonoResponse {
	valid: boolean;
	message: string;
	code_id: number | null;
	restrictions?: {
		already_used_this_month: boolean;
		code_valid_for_month: string;
		current_month: string;
		can_use_now: boolean;
	};
}

// REMOVED: 'verification' and 'blocked' steps — BTCPay confirms automatically, no preimage needed
export type PaymentStep =
	| 'payment-choice'
	| 'btcpay-method' //new step: separates BTCPay choices (Lightning, On Chain) from Probono
	| 'terms'
	| 'lightning'
	| 'onchain-wait'
	//'redirecting'        // replaces qr-display
	| 'probono-entry'
	//'onchain-address'
	| 'return'
    | 'slot-unavailable'
	/** Redeeming a code the client never had to type — see `autoProBonoCode`. */
	| 'probono-auto'
	| 'success'
	| 'error';

/*interface OnchainPaymentResponse {
	id: number;
	address: string;
	qr_svg: string;
	message: string;
	platform_fee_percentage: number;
	expires_at: string;
}*/

interface OnchainStatusResponse {
	payment_id: number;
	address: string;
	amount_received_sats: number | null;
	paid: boolean;
	txid: string | null;
	status: 'waiting' | 'confirming' | 'paid' | 'expired' | 'forwarded';
	message: string;
	expires_at: string;
	expired: boolean;
	// Static-address payments only (see GenerateResponse.mode).
	mode?: "static";
	amount_sats?: number;
	fee_sats?: number;
	amount_btc?: string;
	bip21?: string;
	qr_svg?: string;
}

/** Modal for booking a slot: Lightning invoice (QR/verify) or Pro Bono code; fetches user, invoice, validates and books. */
export default function PaymentModal({
	isOpen,
	onClose,
    onStepChange,
    onSlotReleased,
	lawyerId,
	lawyerNpub,
	lawyerBadged = false,
	selectedDate,
	timeSlotDisplay,
	slotStartTime,
	slotEndTime,
    resume,
	onPaymentSuccess,
	embedded = false,
	phoneChoice = false,
	onRequestProBono,
	autoProBonoCode = null,
	onProBonoCodeRefused,
}: PaymentModalProps) {
	const theme = useTheme();
	const isNarrow = useMediaQuery(theme.breakpoints.down("sm"));
	// Start on the applying screen when a code was handed to us, so the payment-method choice
	// never flashes up before being replaced.
	// PAYMENT_GATE: with payments off a pro bono code is the only route, so skip the choice.
	const normalStep: PaymentStep =
		!PAYMENTS_ENABLED && lawyerBadged && !phoneChoice ? 'probono-entry' : 'payment-choice';
	const [step, setStep] = useState<PaymentStep>(autoProBonoCode ? 'probono-auto' : normalStep);
	//const [invoiceData, setInvoiceData] = useState<InvoiceResponse | null>(null);
	// When a persisted invoice is rehydrated after a reload, its own display fields
	// (recorded at generation time) take precedence over the live props, since the
	// parent's selection state doesn't survive a reload.
	//const [resumed, setResumed] = useState<PendingInvoice | null>(null);
	// REMOVED: preimage state
	const [proBonoCode, setProBonoCode] = useState("");
	const [, setValidatedCodeId] = useState<number | null>(null);
	const [verifying, setVerifying] = useState(false);
	const [errorMessage, setErrorMessage] = useState("");
	const [successMessage, setSuccessMessage] = useState("");
	// REMOVED: isBlocked, closeTimer states
	const [agreeToTerms, setAgreeToTerms] = useState(false);
	const [isProBono, setIsProBono] = useState(false);
	const [phoneMethod, setPhoneMethod] = useState<'code' | 'request' | 'pay' | null>(null);
	const [isOnchain, setIsOnchain] = useState(false);
	const [userId, setUserId] = useState<number | null>(null);
	const [returnCtx, setReturnCtx] = useState<PendingPayment | null>(null);
	// On-chain staged progress (mirrors the previous OnchainPaymentModal's
    const [slotProblem, setSlotProblem] = useState<'taken' | 'expired' | null>(null);
	// waiting → detected → confirmed feedback instead of a bare spinner).
	const [onchainStatus, setOnchainStatus] = useState<'waiting' | 'confirming' | 'settled'>('waiting');
	const [onchainTxid, setOnchainTxid] = useState<string | null>(null);
	const [onchainAmountSats, setOnchainAmountSats] = useState<number | null>(null);
	const [onchainForwardError, setOnchainForwardError] = useState<string | null>(null);
	// Guards the one-time 0-conf booking + lawyer DM so repeated polls don't duplicate it.
	const onchainBookedRef = useRef(false);
	// Static-address mode: what to show while waiting, and what the booking must carry. The
	// refs are read inside the polling interval, where state would be stale.
	const [onchainStatic, setOnchainStatic] = useState<OnchainStaticInfo | null>(null);
	const onchainStaticRef = useRef(false);
	const onchainPaymentIdRef = useRef<number | null>(null);
	// The hold reserve_slot returned, so the paywall can keep it once the payment is seen.
	const holdIdRef = useRef<number | null>(null);
    const lightningMetaRef = useRef<{ paymentTier?: string; lightningPaymentHash?: string; paymentProofKey?: string }>({});

    // Once payment confirms we must NOT release the hold on close.
    const confirmedRef = useRef(false);
    const paymentStartedRef = useRef(false); // true once we've shown an invoice / opened a checkout

    // Effective booking context. On resume the parent's selection props are gone (a reload
    // wiped them), so the persisted record is the source of truth; live props otherwise.
    const ctxDateISO  = resume?.selectedDateISO ?? (selectedDate ? selectedDate.toISOString() : null);
    const ctxTimeSlot = resume?.timeSlotDisplay ?? timeSlotDisplay;
    const ctxStartISO = resume?.slotStartISO ?? (slotStartTime ? slotStartTime.toISOString() : null);
    const ctxEndISO   = resume?.slotEndISO   ?? (slotEndTime   ? slotEndTime.toISOString()   : null);

    const releaseHold = () => {
        if (confirmedRef.current) return;        // paid — the hold is now a real booking
        if (paymentStartedRef.current) return;   // payment in flight elsewhere — keep holding the slot
        if (!ctxStartISO || !ctxEndISO) return;
        api.post("/db_api/release_slot", {
            lawyer_id: parseInt(lawyerId, 10),
            start_time: ctxStartISO,
            end_time: ctxEndISO,
        }).catch((e) => console.error("release_slot failed:", e));
    };


    useEffect(() => { onStepChange?.(step); }, [step, onStepChange]);


    // Fetch the user ID when the modal opens (unchanged)
	useEffect(() => {
		const fetchUser = async () => {
			try {
				const { data } = await api.get(`/db_api/user`);
				if (data.user && data.user.id) {
					setUserId(data.user.id);
				}
			} catch (err) {
				console.error("Failed to fetch user for pro bono booking:", err);
			}
		};

		if (isOpen) {
			fetchUser();
		}
	}, [isOpen]);

    // Resume a payment the parent has validated (same lawyer, live TTL, real method).
    useEffect(() => {
        if (!isOpen || !resume) return;
        paymentStartedRef.current = true;   // a real payment exists → never release the hold
        if (resume.method === "onchain") {
            setIsProBono(false); setIsOnchain(true);
            setOnchainTxid(null); setOnchainAmountSats(null); setOnchainForwardError(null);
            setOnchainStatus("waiting"); setStep("onchain-wait");
            onchainBookedRef.current = resume.booked === true;
            startOnchainPoll(resume.invoiceId);   // re-watch the same payment; no new one, no new tab
            return () => stopOnchainPoll();
        }
        // Lightning with a cached invoice: reopen straight into it, same as onchain above
        // — reusing the already-cached invoice, never calling reserve_slot/generate-invoice
        // again. Applies to every sub-tier (bolt11/bolt12/zap/manual-confirm), not just the
        // ones that can never auto-resolve — a dropped record leaves the hold intact but no
        // UI left to finish paying or manually re-check a BOLT12-offer match.
        if (resume.method === "lightning" && isLightningResumable(resume)) {
            setIsProBono(false); setIsOnchain(false);
            lightningMetaRef.current = {
                paymentTier: resume.paymentTier,
                lightningPaymentHash: resume.lightningPaymentHash,
                paymentProofKey: resume.paymentProofKey,
            };
            setStep("lightning");
            return;
        }
        // No cached invoice to resume against (legacy record, or caching failed) — nothing
        // to render, so go straight to settle-or-expire.
        setReturnCtx(resume); setStep("return");
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, resume]);

    // REMOVED: resumption QR code -> handled elsewhere

    // REMOVED: isBlocked auto-close timer effect
    // REMOVED: closeTimer cleanup effect

    // REMOVED: QR Code display logic and invoice fetching logic -> handled in BTCPay Server redirect

    // Build the booking context once, from live props (single source of truth for the in-modal path).
    const buildCtx = (method: PaymentMethod, invoiceId: number, checkoutUrl?: string): PendingPayment => ({
		lawyerId, method, invoiceId, isHire: false, lawyerNpub: lawyerNpub ?? null,
		checkoutUrl,
		selectedDateISO: ctxDateISO,
		timeSlotDisplay: ctxTimeSlot,
		slotStartISO: ctxStartISO,
		slotEndISO: ctxEndISO,
		createdAtISO: new Date().toISOString(),
		...(method === 'lightning' ? lightningMetaRef.current : {}),
	});


    /**
     * `overrideCode` lets the auto-redeem path (see `autoProBonoCode`) run without waiting a
     * render for `proBonoCode` state to land. Same function either way, so a typed code and a
     * handed-over one take exactly one path through the paywall.
     */
    const validateMonthlyProBonoCode = async (overrideCode?: string) => {
        if (verifying) return;
        const trimmedCode = (overrideCode ?? proBonoCode).trim();

        if (!isProBonoCodeFormat(trimmedCode)) {
        setErrorMessage("Invalid code format (expected XXXX-XXXX-XXXX-XXXX)");
        return;
        }

        if (!userId) {
        setErrorMessage("You must be logged in to use pro bono codes.");
        return;
        }

        setVerifying(true);
        setErrorMessage("");

        try {
        const response = await paywallFetch(`/validate-monthly-probono-code`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
            code: trimmedCode,
            lawyer_id: parseInt(lawyerId),
            user_id: userId,
            }),
        });

        const result: ValidateMonthlyProBonoResponse = await response.json();

        if (result.valid && result.code_id) {
            setValidatedCodeId(result.code_id);
            await bookSlotWithMonthlyProBono(trimmedCode);
        } else {
            let message = result.message;
            if (result.restrictions && !result.restrictions.can_use_now) {
                message += `\n\n💡 This code is for ${result.restrictions.code_valid_for_month}. Current month is ${result.restrictions.current_month}.`;
            }
            setErrorMessage(message);
        }
        } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Failed to validate code');
        } finally {
        setVerifying(false);
        }
    };

    const bookSlotWithMonthlyProBono = async (code: string) => {
        try {
        const bookingId = await bookSlot();

        // The booking id lets the paywall confirm this booking as it redeems the code.
        const res = await paywallFetch(`/use-monthly-probono-code`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
            code,
            user_id: userId,
            booking_id: bookingId,
            }),
        });

        // `paywallFetch` is a bare fetch, so a refusal arrives as a response, not a throw. Without
        // this check a spent code still showed "confirmed" over a booking the paywall had cancelled.
        // The hold is only a real booking once the paywall accepted the code, hence the late flag.
        if (!res.ok) {
            const body = await res.json().catch(() => null) as { error?: string } | null;
            setErrorMessage(body?.error || "This pro bono code could not be used.");
            setIsProBono(false);
            setProBonoCode("");
            setValidatedCodeId(null);
            setStep(normalStep);
            onProBonoCodeRefused?.();
            return;
        }
        confirmedRef.current = true;

        setSuccessMessage("Pro bono booking confirmed! Your consultation is scheduled.");
        setStep('success');

        if (onPaymentSuccess) {
            try { await onPaymentSuccess(); } catch (err) { console.error(err); }
        }

        setTimeout(() => handleClose(), 10000);
        } catch (error) {
        setErrorMessage(extractApiError(error));
        setStep('error');
        }
    };

    /**
     * Redeem a code the client never typed. Fires once, on mount, when `autoProBonoCode` is
     * set — the ref guard matters because redeeming spends the code, so a re-fired effect
     * would spend a second one.
     *
     * On failure it drops to `probono-entry` with the code filled in: `validate` reports every
     * rejection as a 200 with `valid: false`, and the reason has to be visible rather than
     * leaving the client on a spinner. That fallback is also what covers a stale notification.
     */
    const autoRedeemRan = useRef(false);
    useEffect(() => {
        if (!isOpen || !autoProBonoCode || autoRedeemRan.current) return;
        // Nothing to book against — the caller should not have got here, but redeeming without
        // a slot would burn the code for nothing.
        if (!slotStartTime || !slotEndTime) return;
        // `userId` arrives from its own async fetch above. Waiting for it is load-bearing, not
        // defensive: firing first means `validate` bails at its logged-in guard while the ref
        // below has already been set, so the redemption would silently never happen again.
        if (!userId) return;

        autoRedeemRan.current = true;
        setProBonoCode(autoProBonoCode);
        setIsProBono(true);

        void (async () => {
            await validateMonthlyProBonoCode(autoProBonoCode);
            // `validate` signals failure only through `errorMessage`, so "did it move us off
            // this screen" is what distinguishes success from rejection here.
            setStep((s) => (s === 'probono-auto' ? 'probono-entry' : s));
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, autoProBonoCode, slotStartTime, slotEndTime, userId]);

    // REMOVED: validateProBonoCode
    // REMOVED: verifyPayment function — no preimage needed, BTCPay confirms server-side

    // Book the slot (used only by the in-modal Pro Bono flow now; BTCPay booking
    // happens on the /payment/return page after redirect).
    const bookSlot = async () => {
        //REMOVED: resume invoice -> now handled by the return page and calendar banner
        if (!ctxStartISO || !ctxEndISO) {
        console.error('Missing slot start or end time');
        return;
        }
        // UTC end-to-end: send proper UTC ISO strings (backend columns are now `timestamptz`).
        const { data } = await api.post<{ id?: number | null }>('/db_api/add_booked_slot', {
        start_time: ctxStartISO,
        end_time: ctxEndISO,
        lawyer_id: parseInt(lawyerId),
        });
        return data?.id ?? null;
    };



    const handleClose = () => {
        releaseHold();
        setStep('payment-choice');
        //setInvoiceData(null);
        setProBonoCode("");
        setValidatedCodeId(null);
        setErrorMessage("");
        setSuccessMessage("");
        setVerifying(false);
        setAgreeToTerms(false);
        setIsProBono(false);
        setIsOnchain(false);
        stopOnchainPoll();
        setOnchainStatus('waiting');
        setOnchainTxid(null);
        setOnchainAmountSats(null);
        setOnchainForwardError(null);
        onchainBookedRef.current = false;
        setOnchainStatic(null);
        onchainStaticRef.current = false;
        onchainPaymentIdRef.current = null;
        holdIdRef.current = null;
        confirmedRef.current = false;
        paymentStartedRef.current = false;
        onClose();
        //window.location.reload();
    };

    // Explicit cancel: the user is abandoning this attempt, so drop the resume record and
    // free the hold immediately (the only case where a started payment releases its slot).
    const handleCancel = () => {
        paymentStartedRef.current = false;
        clearPendingPayment(lawyerId);
        handleClose();
    };


    // Re-arranged payment checkout into two branches: Lightning payment and BTCPay invoice/payment redirect to the hosted checkout.

    const handleProceedToPayment = async () => {
        if (!agreeToTerms) return;
        if (!ctxStartISO || !ctxEndISO) return;
        // Claim the slot when payment actually starts -> similar to concert ticket systems.
        try {
            const res = await api.post("/db_api/reserve_slot", {
                lawyer_id: parseInt(lawyerId, 10),
                start_time: ctxStartISO,
                end_time: ctxEndISO,
                payment_method: isOnchain ? "onchain" : "lightning",
            });
            if (res.data?.status === "already_booked") {
                setErrorMessage("You've already booked this time slot.");
                setStep("error"); return;
            }
            holdIdRef.current = typeof res.data?.id === "number" ? res.data.id : null;
        } catch (err) {
            const status = axios.isAxiosError(err) ? err.response?.status : undefined;
            if (status === 409) { setSlotProblem("taken"); setStep("slot-unavailable"); return; }
            if (status === 400) { setSlotProblem("expired"); setStep("slot-unavailable"); return; }
            console.error("reserve_slot failed:", err);
            setErrorMessage("Failed to reserve this slot. Please try again.");
            setStep("error");
            releaseHold();
            onSlotReleased?.();
            return;
        }
        if (isOnchain) startOnchainNewTab();
        else setStep('lightning');            // LightningPaymentModal mounts + generates invoice
        };

    // LIGHTNING: persist for resume when the invoice id arrives, then on paid → return view
    const onLightningInvoice = (invoiceId: number, paymentMethod: string, lightningPaymentHash: string, invoice: LightningInvoiceResponse) => {
        lightningMetaRef.current = {
            paymentTier: paymentMethod,
            lightningPaymentHash: lightningPaymentHash || undefined,
        };
        persistPendingPayment({ ...buildCtx('lightning', invoiceId), lightningInvoice: invoice });
    };

    // Cache which sub-view (invoice vs. external zap page) the client is on, so a reload
    // resumes into the same one — e.g. switching back via "Pay with invoice payment
    // instead" means the next reload resumes into the invoice view again, not zap.
    const onLightningViewModeChange = (mode: "bolt12" | "bolt11" | "zap") => {
        updatePendingPayment(lawyerId, { viewMode: mode });
    };

    const onLightningPaid = (invoiceId: number) => { confirmedRef.current = true; setReturnCtx(buildCtx('lightning', invoiceId)); setStep('return'); };

    // Alternative to onLightningPaid for a client who paid via the lawyer's BOLT12
    // offer instead of the invoice's own BOLT11. This is a heuristic (amount + time
    // window) match, not an exact payment_hash one, so it must be recorded as its own
    // tier — overriding whatever tier the original invoice had — rather than reusing
    // lightningMetaRef.current.paymentTier as-is, which would misreport the weaker
    // guarantee as the original (possibly auto-confirming) tier.
    const onLightningOfferPaid = (invoiceId: number) => {
        lightningMetaRef.current = { ...lightningMetaRef.current, paymentTier: "nwc_offer_match" };
        onLightningPaid(invoiceId);
    };

    // Alternative to onLightningPaid for lud16_manual_confirm: a payment-proof screenshot
    // was uploaded instead of a preimage. The booking still lands awaiting lawyer review
    // (same as the preimage path), so this reuses the exact same 'return' transition.
    const onLightningProofSubmitted = (invoiceId: number, proofKey: string) => {
        lightningMetaRef.current = { ...lightningMetaRef.current, paymentProofKey: proofKey };
        confirmedRef.current = true;
        const ctx = buildCtx('lightning', invoiceId);
        // Re-persist with the proof key included — onLightningInvoice's earlier persist
        // predates the upload, so without this a reload before add_booked_slot fires would
        // resume a record missing paymentProofKey and fall back into the dead-end
        // check-payment poll (nothing ever sets invoices.paid for this sub-path).
        persistPendingPayment(ctx);
        setReturnCtx(ctx);
        setStep('return');
    };

    // ON-CHAIN: open BTCPay in a NEW tab, poll in THIS tab, and surface a staged
    // waiting → detected → confirmed progress view (no bare, endless spinner).
    const onchainPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

    // Fire the booking + lawyer DM exactly once, as soon as BTCPay first sees the
    // transaction (0-conf). Full settlement still gates the lawyer payout on the
    // backend, but the client's slot is secured the moment the tx is detected.
    const completeOnchainBooking = async () => {
        if (onchainBookedRef.current) return;
        onchainBookedRef.current = true;
        if (ctxStartISO && ctxEndISO) {
            try {
                await api.post('/db_api/add_booked_slot', {
                    start_time: ctxStartISO,
                    end_time: ctxEndISO,
                    lawyer_id: parseInt(lawyerId),
                    // Static mode: the backend checks the watcher has seen this payment, and
                    // records it against the booking. BTCPay mode never sent it, and still doesn't.
                    ...(onchainStaticRef.current && onchainPaymentIdRef.current != null
                        ? { onchain_payment_id: onchainPaymentIdRef.current }
                        : {}),
                });
                confirmedRef.current = true;
                updatePendingPayment(lawyerId, { booked: true });
            } catch (e) {
                console.error('add_booked_slot failed (onchain 0-conf):', e);
                // 409 → the hold lapsed and someone else took the slot. The payment is real,
                // so keep polling it to settlement but tell the user their slot is gone.
                const status = axios.isAxiosError(e) ? e.response?.status : undefined;
                if (status === 409) { setSlotProblem('taken'); setStep('slot-unavailable'); }
                // 400 → the backend hasn't recorded the payment as seen yet. Let the next
                // poll try again rather than leaving the slot unbooked.
                else if (status === 400) { onchainBookedRef.current = false; }
            }
        }
    };

    // Watch an existing on-chain payment. Used both by a fresh checkout and by resume,
    // which must NOT create a second payment.
    const startOnchainPoll = (paymentId: number) => {
        stopOnchainPoll();
        onchainPollRef.current = setInterval(async () => {
        try {
            const r = await paywallFetch(`/check-onchain-payment?payment_id=${paymentId}`);
            const s: OnchainStatusResponse & { forward_error?: string } = await r.json();
            if (typeof s.forward_error === 'string') setOnchainForwardError(s.forward_error);
            if (s.mode === 'static') {
                onchainStaticRef.current = true;
                onchainPaymentIdRef.current = paymentId;
                // After a reload the modal reopens with nothing to show; the poll brings it back.
                if (s.qr_svg && s.bip21 && typeof s.amount_sats === 'number') {
                    const info: OnchainStaticInfo = {
                        address: s.address, amountSats: s.amount_sats, amountBtc: s.amount_btc ?? "", feeSats: s.fee_sats ?? null,
                        bip21: s.bip21, qrSvg: s.qr_svg, expiresAt: s.expires_at,
                    };
                    setOnchainStatic((prev) => prev ?? info);
                }
            }
            if (s.txid) {
                // Transaction detected — BTCPay has seen it (may still be 0-conf).
                setOnchainTxid(s.txid);
                if (typeof s.amount_received_sats === 'number') setOnchainAmountSats(s.amount_received_sats);
                await completeOnchainBooking();
                if (s.paid === true) {
                    setOnchainStatus('settled');
                    stopOnchainPoll();
                    clearPendingPayment(lawyerId);   // settled → must never resume again
                }
                else setOnchainStatus('confirming');
            } else if (s.expired === true) {
                stopOnchainPoll();
                clearPendingPayment(lawyerId);
                setErrorMessage("Payment expired before any transaction was detected.");
                setStep('error');
            } else {
                setOnchainStatus('waiting');
            }
        } catch { /* transient */ }
        }, 5000);
    };

    const startOnchainNewTab = async () => {
    setStep('onchain-wait'); setErrorMessage("");
    setOnchainStatus('waiting'); setOnchainTxid(null); setOnchainAmountSats(null);
    setOnchainForwardError(null); onchainBookedRef.current = false;
    try {
        // IMPORTANT: do NOT pass a /payment/return redirect for the new tab — the ORIGINAL
        // tab is the single source of truth for booking, avoiding a cross-tab double-book.
        const res = await paywallFetch(`/generate-onchain-payment`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            lawyer_id: parseInt(lawyerId),
            ...(holdIdRef.current != null ? { slot_id: holdIdRef.current } : {}),
        }),
        });
        if (!res.ok) throw new Error((await res.json()).error || "Failed to create payment");
        const data: GenerateResponse = await res.json();

        // Static mode: pay the lawyer's own address from any wallet, shown right here. No
        // second tab, so nothing to reopen.
        if (data.mode === "static") {
            if (!data.address || !data.bip21 || !data.qr_svg || typeof data.amount_sats !== "number") {
                throw new Error("The payment details are incomplete. Please try again.");
            }
            onchainStaticRef.current = true;
            onchainPaymentIdRef.current = data.id;
            setOnchainStatic({
                address: data.address, amountSats: data.amount_sats, amountBtc: data.amount_btc ?? "", feeSats: data.fee_sats ?? null,
                bip21: data.bip21, qrSvg: data.qr_svg, expiresAt: data.expires_at ?? "",
            });
            persistPendingPayment(buildCtx('onchain', data.id));
            paymentStartedRef.current = true;
            startOnchainPoll(data.id);
            return;
        }

        if (!data.checkout_url) throw new Error("BTCPay did not return a checkout URL");

        persistPendingPayment(buildCtx('onchain', data.id, data.checkout_url));
        window.open(data.checkout_url, "_blank", "noopener,noreferrer");
        paymentStartedRef.current = true;

        startOnchainPoll(data.id);
    } catch (e) {
        setErrorMessage(e instanceof Error ? e.message : "Failed to start checkout"); setStep('error');
    }
    };

    const stopOnchainPoll = () => {
        if (onchainPollRef.current) { clearInterval(onchainPollRef.current); onchainPollRef.current = null; }
        };
        useEffect(() => () => stopOnchainPoll(), []);   // clear on unmount



    if (!isOpen) return null;

    const bookingWhen = ctxDateISO ? new Date(ctxDateISO)?.toLocaleDateString("en-US", {
        weekday: "long", year: "numeric", month: "long", day: "numeric",
    }): undefined;

    const title =
        step === "payment-choice" ? "Choose booking method"
        : step === "btcpay-method" ? "Pay in Bitcoin"
        : step === "slot-unavailable" ? "Time slot unavailable"
        : step === "terms" ? "Consultation agreement"
        : isProBono ? "Pro bono booking"
        : isOnchain ? "On-chain Bitcoin payment"
        : "Lightning Network payment";

    // Mirrors the booking page's step eyebrow so the handoff reads as one journey
    // rather than a separate dialog appearing over it.
    const stepEyebrow =
        step === "payment-choice" ? "Step 2 of 2 · Choose booking method"
        : step === "btcpay-method" ? "Pay in Bitcoin · Choose method"
        : step === "terms" ? "Pay in Bitcoin · Review terms"
        : step === "probono-auto" ? "Applying your pro bono code"
        : step === "probono-entry" ? "Redeem Pro Bono Code"
        : step === "lightning" ? "Pay in Bitcoin · Lightning"
        : step === "onchain-wait" ? "Pay in Bitcoin · On-chain"
        : step === "slot-unavailable" ? "Slot no longer available"
        : step === "error" ? "Something went wrong"
        : "Booking Confirmed";

    const maxWidth = step === "onchain-wait" && onchainStatic ? "md"
        : step === "lightning" || step === "onchain-wait" || step === "return" ? "sm" : "md";

    const body = (
        <>
            {/* Booking summary — same quiet strip the booking page uses. */}
            <Box sx={{ p: 2, bgcolor: "action.hover", borderRadius: 1, mb: 3, ...(phoneChoice && { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }) }}>
            <Typography variant="body2">
                {[bookingWhen, timeSlotDisplay].filter(Boolean).join(" · ")}
            </Typography>
            {phoneChoice && step === "payment-choice" && (
                <Button size="small" onClick={handleClose} sx={{ minHeight: 44, flexShrink: 0, textTransform: "none" }}>Change</Button>
            )}
            </Box>

            {step === "payment-choice" && errorMessage && (
                <Alert severity="error" sx={{ mb: 2, whiteSpace: "pre-line" }}>{errorMessage}</Alert>
            )}

            {/* payment-choice, phone layout */}
            {step === "payment-choice" && phoneChoice && (
            <PhoneMethodChoice
                lawyerBadged={lawyerBadged}
                canUseCode={Boolean(userId)}
                method={phoneMethod}
                onMethod={setPhoneMethod}
                onContinue={() => {
                    if (phoneMethod === 'code') { setIsProBono(true); setStep('probono-entry'); }
                    else if (phoneMethod === 'request') onRequestProBono?.();
                    else if (phoneMethod === 'pay') setStep('btcpay-method');
                }}
            />
            )}

            {/* payment-choice */}
            {step === "payment-choice" && !phoneChoice && (
            <>
                <Stack direction={{ xs: "column", md: "row" }} spacing={2}>
                {lawyerBadged && (
                <Card
                    variant="outlined"
                    sx={{
                    flex: 1, p: 3,
                    cursor: userId ? "pointer" : "not-allowed",
                    opacity: userId ? 1 : 0.6,
                    "&:hover": userId ? { borderColor: "success.main" } : undefined,
                    }}
                    onClick={() => { if (!userId) return; setIsProBono(true); setStep("probono-entry"); }}
                >
                    <VolunteerActivismIcon color="success" sx={{ fontSize: 32, mb: 1 }} />
                    <Typography variant="h6" sx={{ fontWeight: 600 }}>Pro Bono Code</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                    Book a free consultation with a lawyer-provided code.
                    </Typography>
                    <Typography variant="caption" sx={{ display: "block" }}>✓ No payment required</Typography>
                    <Typography variant="caption" sx={{ display: "block" }}>✓ Lawyer-provided code</Typography>
                    <Typography variant="caption" sx={{ display: "block" }}>✓ One-time use code</Typography>
                    {!userId && (
                    <Typography variant="caption" color="warning.main" sx={{ display: "block", mt: 1 }}>
                        Log in to use a pro bono code.
                    </Typography>
                    )}
                </Card>
                )}

                {/* PAYMENT_GATE: the paid route, replaced by a notice while it is withheld. */}
                {PAYMENTS_ENABLED ? (
                <Card
                    variant="outlined"
                    sx={{ flex: 1, p: 3, cursor: "pointer", "&:hover": { borderColor: "primary.main" } }}
                    onClick={() => setStep("btcpay-method")}
                >
                    <CurrencyBitcoinIcon color="warning" sx={{ fontSize: 32, mb: 1 }} />
                    <Typography variant="h6" sx={{ fontWeight: 600 }}>Payment Mode in Bitcoin</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                    Pay in Bitcoin — settled securely on BTC Pay Server.
                    </Typography>
                    <Typography variant="caption" sx={{ display: "block" }}>✓ Self-hosted, no middleman</Typography>
                    <Typography variant="caption" sx={{ display: "block" }}>✓ Secure hosted checkout</Typography>
                    <Typography variant="caption" sx={{ display: "block" }}>✓ No processing fees</Typography>
                </Card>
                ) : (
                <Alert severity="info" sx={{ flex: 1 }}>
                    <AlertTitle>{PAYMENTS_DISABLED_TITLE}</AlertTitle>
                    {lawyerBadged ? PAYMENTS_DISABLED_BODY : NO_BOOKING_ROUTE_BODY}
                </Alert>
                )}
                </Stack>
                <Button onClick={handleClose} sx={{ textTransform: "none", mt: 3 }}>← Cancel</Button>
            </>
            )}

            {/* btcpay-method */}
            {step === "btcpay-method" && (
            <>
                <Stack direction={{ xs: "column", md: "row" }} spacing={2}>
                <Card
                    variant="outlined"
                    sx={{ flex: 1, p: 3, cursor: "pointer", "&:hover": { borderColor: "primary.main" } }}
                    onClick={() => { setIsProBono(false); setIsOnchain(false); setStep("terms"); }}
                >
                    <BoltIcon color="warning" sx={{ fontSize: 32, mb: 1 }} />
                    <Typography variant="h6" sx={{ fontWeight: 600 }}>LNURL</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                    Lightning — instant, low fee.
                    </Typography>
                    <Typography variant="caption" sx={{ display: "block" }}>✓ Instant confirmation</Typography>
                    <Typography variant="caption" sx={{ display: "block" }}>✓ Low fees</Typography>
                </Card>

                <Card
                    variant="outlined"
                    sx={{ flex: 1, p: 3, cursor: "pointer", "&:hover": { borderColor: "primary.main" } }}
                    onClick={() => { setIsProBono(false); setIsOnchain(true); setStep("terms"); }}
                >
                    {/* Worded to be true whichever on-chain mode the paywall runs: a BTCPay
                        checkout and a static address are both paid from the client's own wallet. */}
                    <CurrencyBitcoinIcon color="warning" sx={{ fontSize: 32, mb: 1 }} />
                    <Typography variant="h6" sx={{ fontWeight: 600 }}>On-chain Bitcoin</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                    Pay from your own Bitcoin wallet.
                    </Typography>
                    <Typography variant="caption" sx={{ display: "block" }}>✓ Scan a QR code or copy the address</Typography>
                    <Typography variant="caption" sx={{ display: "block" }}>✓ 24-hour payment window</Typography>
                </Card>
                </Stack>
                <Button onClick={() => setStep("payment-choice")} sx={{ textTransform: "none", mt: 3 }}>
                ← Back
                </Button>
            </>
            )}

            {/* terms (platform fee removed) */}
            {step === "terms" && (
            <>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                Please review before continuing to payment.
                </Typography>
                <Card variant="outlined" sx={{ p: 3, mb: 2 }}>
                <Typography variant="body2" sx={{ mb: 1.25 }}>
                    {isOnchain
                        ? <>· You&apos;ll be shown where to send the payment and the exact amount, and you&apos;ll pay from your own Bitcoin wallet.</>
                        : <>· You&apos;ll be redirected to BTCPay&apos;s secure checkout to complete payment.</>}
                </Typography>
                <Typography variant="body2" sx={{ mb: 1.25 }}>
                    · The consultation fee is paid directly to the lawyer — no platform fee.
                </Typography>
                <Typography variant="body2">
                    · Ensure you&apos;re available at the scheduled time; no-shows are not credited.
                </Typography>
                </Card>
                <Box sx={{ display: "flex", justifyContent: "center", mb: 2 }}>
                <FormControlLabel
                    control={<Checkbox checked={agreeToTerms} onChange={(e) => setAgreeToTerms(e.target.checked)} />}
                    label={
                    <Typography variant="body2">
                        I agree to the consultation terms and wish to proceed to payment.
                    </Typography>
                    }
                    sx={{ mx: 0 }}
                />
                </Box>
                <Stack spacing={1}>
                {/* Label still states WHY it's disabled rather than just greying out. */}
                <Button
                    variant="contained" size="large"
                    disabled={!agreeToTerms}
                    onClick={handleProceedToPayment}
                    sx={{ textTransform: "none", fontWeight: 600 }}
                >
                    {agreeToTerms ? "Proceed to payment" : "Accept the terms to continue"}
                </Button>
                <Button onClick={() => setStep("btcpay-method")} sx={{ textTransform: "none" }}>
                    ← Choose a different method
                </Button>
                </Stack>
            </>
            )}

            {/* probono-entry */}
            {step === "probono-auto" && (
            <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2, py: 5 }}>
                <CircularProgress size={28} />
                <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>
                    Applying your approved pro bono code…
                </Typography>
            </Box>
            )}

            {step === "probono-entry" && (
            <>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                Enter your pro bono code (XXXX-XXXX-XXXX-XXXX). Valid for the current month,
                for one booking with this lawyer.
                </Typography>
                <TextField
                fullWidth
                label="Pro Bono Code"
                placeholder="XXXX-XXXX-XXXX-XXXX"
                value={proBonoCode}
                onChange={(e) => { setProBonoCode(e.target.value); setErrorMessage(""); }}
                slotProps={{ htmlInput: { maxLength: 64, autoCapitalize: "characters", style: { fontFamily: "monospace", fontSize: "0.85rem" } } }}
                disabled={verifying}
                helperText="16 letters and digits, with or without dashes"
                sx={{ mb: 2 }}
                />
                {errorMessage && <Alert severity="error" sx={{ mb: 2, whiteSpace: "pre-line" }}>{errorMessage}</Alert>}
                <Stack spacing={1}>
                <Button
                    variant="contained" color="success"
                    disabled={verifying || !isProBonoCodeFormat(proBonoCode)}
                    // Wrapped, not passed directly: the function now takes an optional override
                    // code, and React would hand it the click event as that argument.
                    onClick={() => validateMonthlyProBonoCode()}
                    startIcon={verifying ? <CircularProgress size={18} color="inherit" /> : undefined}
                    sx={{ textTransform: "none", fontWeight: 600 }}
                >
                    {verifying ? "Validating…" : "Redeem & book"}
                </Button>
                <Button disabled={verifying} onClick={() => setStep("payment-choice")} sx={{ textTransform: "none" }}>
                    ← Back
                </Button>
                </Stack>
            </>
            )}

            {/* redirecting */}
            {step === "lightning" && (
            <LightningPaymentModal
                lawyerId={lawyerId}
                resumeInvoice={
                    resume?.method === "lightning" && isLightningResumable(resume) && resume.lightningInvoice
                        ? { invoice: resume.lightningInvoice, viewMode: resume.viewMode }
                        : undefined
                }
                onViewModeChange={onLightningViewModeChange}
                onInvoiceCreated={onLightningInvoice}
                onPaid={onLightningPaid}
                onProofSubmitted={onLightningProofSubmitted}
                onOfferPaid={onLightningOfferPaid}
                onError={(m) => { setErrorMessage(m); setStep("error"); }}
                onBack={() => {
                    paymentStartedRef.current = false;
                    void releaseHold(); // frees the slot
                    clearPendingPayment(lawyerId);
                    setStep("btcpay-method");}}
            />
            )}

            {step === "onchain-wait" && (
            <Box sx={{ textAlign: "center", py: 4 }}>
                {onchainStatus === "waiting" && onchainStatic && (
                <Box sx={{ textAlign: "left", border: 1, borderColor: "divider", borderRadius: 1.5, overflow: "hidden", bgcolor: "background.paper" }}>
                    {/* QR beside the details from md up; below that, details then QR then the rest. */}
                    <Box sx={{
                        display: "grid", gap: { xs: 2.5, md: 4 }, p: { xs: 2.5, md: 4 }, alignItems: "start",
                        gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "auto minmax(0, 1fr)" },
                        gridTemplateAreas: { xs: '"top" "qr" "bottom"', md: '"qr top" "qr bottom"' },
                    }}>
                    <Box sx={{ gridArea: "qr", display: "flex", flexDirection: "column", alignItems: "center", gap: 1 }}>
                        {/* The frame follows the theme; the code inside stays QR_INK on QR_PAPER. */}
                        <Box sx={{ p: 2, borderRadius: 3, border: 1, borderColor: "divider", bgcolor: (t) => t.palette.brand.surface2 }}>
                        <Box
                            sx={{
                            bgcolor: QR_PAPER, p: 1, lineHeight: 0, width: { xs: 196, md: 220 },
                            "& svg": { display: "block", width: "100%", height: "auto" },
                            "& svg rect": { fill: QR_PAPER },
                            "& svg path": { fill: QR_INK },
                            }}
                            dangerouslySetInnerHTML={{ __html: onchainStatic.qrSvg }}
                        />
                        </Box>
                        <Typography variant="body2" color="text.secondary">Scan with any Bitcoin wallet</Typography>
                    </Box>

                    <Box sx={{ gridArea: "top", display: "flex", flexDirection: "column", gap: 1 }}>
                        {onchainStatic.feeSats != null && (
                        <Box sx={{ display: "flex", justifyContent: "space-between", gap: 2 }}>
                            <Typography variant="body2" color="text.secondary">Consultation fee</Typography>
                            <Typography variant="body2">{onchainStatic.feeSats.toLocaleString()} sats</Typography>
                        </Box>
                        )}
                        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 2 }}>
                            <Typography variant="body2" color="text.secondary">Your unique amount</Typography>
                            <Typography variant="body1" sx={{ fontWeight: 600, fontSize: "1.125rem" }}>{onchainStatic.amountSats.toLocaleString()} sats</Typography>
                        </Box>
                        <Box sx={{ display: "flex", justifyContent: "space-between", gap: 2 }}>
                            <Typography variant="body2" color="text.secondary">In BTC</Typography>
                            <Typography variant="body2">{onchainStatic.amountBtc}</Typography>
                        </Box>
                        <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.5 }}>
                            A few sats under the fee, so we can match your payment to your booking.
                        </Typography>
                        <Box sx={{ borderTop: "2px dashed", borderColor: "divider", mt: 1 }} />
                    </Box>

                    <Box sx={{ gridArea: "bottom", display: "flex", flexDirection: "column", gap: 2 }}>
                        <Box>
                        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, display: "block", mb: 0.75 }}>
                            Lawyer&apos;s Bitcoin address
                        </Typography>
                        <Box sx={{ display: "flex", alignItems: "center", gap: 1, border: 1, borderColor: "divider", borderRadius: 1, py: 0.5, pl: 1.5, pr: 0.5 }}>
                            <Typography variant="body2" sx={{ flex: 1, minWidth: 0, wordBreak: "break-all", letterSpacing: "0.02em" }}>
                            {onchainStatic.address}
                            </Typography>
                            <IconButton aria-label="Copy address" color="primary" sx={{ width: 44, height: 44, bgcolor: "primary.light", borderRadius: 1 }}
                            onClick={() => { void navigator.clipboard?.writeText(onchainStatic.address); }}>
                            <ContentCopyIcon fontSize="small" />
                            </IconButton>
                        </Box>
                        </Box>
                        <Box>
                        <Button size="small" variant="outlined" color="primary" startIcon={<ContentCopyIcon fontSize="small" />}
                            sx={{ textTransform: "none", borderRadius: 999, minHeight: 44, px: 2 }}
                            onClick={() => { void navigator.clipboard?.writeText(onchainStatic.amountBtc); }}>
                            Copy amount (BTC)
                        </Button>
                        </Box>
                        <Box sx={{ p: 1.5, borderRadius: 1, bgcolor: "primary.light", color: "text.primary" }}>
                        <Typography variant="body2">
                            Send <strong>exactly</strong> {onchainStatic.amountSats.toLocaleString()} sats, in a single payment. A different
                            amount, or a payment split in two, can&apos;t be matched to your booking.
                        </Typography>
                        </Box>
                    </Box>
                    </Box>

                    {/* Status strip across the bottom, in both layouts. */}
                    <Box sx={{ bgcolor: (t) => t.palette.brand.surface2, px: 3, py: 2, display: "flex", flexDirection: "column", alignItems: "center", gap: 1.25 }}>
                    <Box sx={{ display: "inline-flex", alignItems: "center", gap: 1, px: 1.75, py: 0.75, borderRadius: 999, bgcolor: "background.paper" }}>
                        <Box component="span" sx={{ width: 8, height: 8, borderRadius: 999, bgcolor: "warning.main" }} />
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>Waiting for payment</Typography>
                    </Box>
                    <Box sx={{ width: "100%", maxWidth: 360 }}><LinearProgress sx={THICK_BAR} /></Box>
                    <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>
                        We&apos;ll detect it here automatically.
                        {onchainStatic.expiresAt && (
                        <> Pay before {new Date(onchainStatic.expiresAt).toLocaleString()}.</>
                        )}
                    </Typography>
                    </Box>
                </Box>
                )}

                {onchainStatus === "waiting" && !onchainStatic && (
                <>
                    <CircularProgress sx={{ mb: 2 }} />
                    <Typography variant="subtitle1" sx={{ fontWeight: 600, mb: 2 }}>Waiting for your payment…</Typography>
                    <Box sx={{ maxWidth: 360, mx: "auto", mb: 2 }}><LinearProgress sx={THICK_BAR} /></Box>
                    <Typography variant="body2" color="text.secondary">
                    We&apos;ll confirm your payment here automatically once it arrives.
                    </Typography>
                    {resume?.checkoutUrl && (
                    <Button
                        variant="outlined" sx={{ mt: 2 }}
                        component="a" href={resume.checkoutUrl} target="_blank" rel="noopener noreferrer"
                    >
                        Reopen BTCPay checkout
                    </Button>
                    )}

                </>
                )}

                {(onchainStatus === "confirming" || onchainStatus === "settled") && (
                <>
                    <Typography
                    variant="h6"
                    sx={{ fontWeight: 700, mb: 1, color: onchainStatus === "settled" ? "success.main" : "text.primary", fontSize: onchainStatus === "settled" ? "2.125rem" : undefined }}
                    >
                    {onchainStatus === "settled" ? "✅ Payment Confirmed!" : "Transaction Detected"}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                    {onchainStatus === "settled"
                        ? "Your on-chain payment has fully confirmed."
                        : "Your booking is confirmed. Waiting for network confirmation — you can safely close this window."}
                    </Typography>

                    {/* Two-stage progress bar: Detected → Confirmed */}
                    <Box sx={{ maxWidth: 360, mx: "auto", mb: 1 }}>
                    <LinearProgress
                        sx={THICK_BAR}
                        variant="determinate"
                        value={onchainStatus === "settled" ? 100 : 33}
                        color={onchainStatus === "settled" ? "success" : "primary"}
                    />
                    <Box sx={{ display: "flex", justifyContent: "space-between", mt: 0.5 }}>
                        <Typography variant="caption" color="text.secondary">Detected</Typography>
                        <Typography
                        variant="caption"
                        sx={{ fontWeight: onchainStatus === "settled" ? 600 : 400 }}
                        color={onchainStatus === "settled" ? "success.main" : "text.secondary"}
                        >
                        Confirmed
                        </Typography>
                    </Box>
                    </Box>

                    {onchainAmountSats != null && (
                    <Typography variant="body2" sx={{ mt: 2 }}>
                        Amount received: <strong>{onchainAmountSats.toLocaleString()} sats</strong>
                    </Typography>
                    )}
                    {onchainTxid && (
                    <Typography variant="caption" component="div" sx={{ mt: 1, wordBreak: "break-all" }}>
                        TxID:{" "}
                        {/* Plain text: a public explorer link may point at the wrong chain or network. */}
                        <span>{onchainTxid}</span>
                    </Typography>
                    )}
                    {onchainForwardError && (
                    <Alert severity="warning" sx={{ mt: 2, textAlign: "left" }}>
                        Your payment is confirmed, but forwarding it to the lawyer is delayed.
                        This is retried automatically — no action needed from you.
                    </Alert>
                    )}
                </>
                )}

                <Box sx={{ mt: 3 }}>
                {onchainStatus === "waiting" ? (
                    <Button onClick={() => { stopOnchainPoll(); handleCancel(); setStep("btcpay-method"); }} sx={{ textTransform: "none" }}>Cancel</Button>
                ) : (
                    <Button
                    variant="contained"
                    onClick={async () => { stopOnchainPoll(); if (onPaymentSuccess) { try { await onPaymentSuccess(); } catch (e) { console.error(e); } } handleClose(); }}
                    sx={{ textTransform: "none", fontWeight: 600 }}
                    >
                    {onchainStatus === "settled" ? "View my consultations" : "Done — view my consultations"}
                    </Button>
                )}
                </Box>
            </Box>
            )}

            {step === "return" && returnCtx && (
            <PaymentReturnView
                pending={returnCtx}
                doneLabel="View my consultations"
                onDone={async () => { if (onPaymentSuccess) { try { await onPaymentSuccess(); } catch (e) { console.error(e); } } handleClose(); }}
            />
            )}

            {step === "success" && (
            <Box sx={{ textAlign: "center", py: 4 }}>
                <CheckCircleIcon color="success" sx={{ fontSize: 64, mb: 1 }} />
                <Typography variant="h6" color="success.main" sx={{ mb: 2, fontWeight: 700 }}>
                🎁 Pro Bono Booking Confirmed!
                </Typography>
                <Alert severity="success" sx={{ textAlign: "left" }}>{successMessage}</Alert>
            </Box>
            )}


            {/* error */}
            {step === "error" && (
            <Box sx={{ textAlign: "center", py: 4 }}>
                <ErrorIcon color="error" sx={{ fontSize: 64, mb: 1 }} />
                <Typography variant="h6" color="error" sx={{ mb: 1 }}>Error</Typography>
                <Typography color="text.secondary" sx={{ whiteSpace: "pre-line", mb: 3 }}>{errorMessage}</Typography>
                <Divider sx={{ mb: 2 }} />
                <Stack spacing={1}>
                {/* Retries into whichever rail the user actually chose. */}
                <Button variant="contained"
                sx={{ textTransform: "none", fontWeight: 600 }}
                onClick={() => {
                    if (isProBono) setStep("probono-entry");
                    else if (isOnchain) startOnchainNewTab();
                    else setStep("lightning");
                }}>
                    Try again
                </Button>
                <Button onClick={handleCancel} sx={{ textTransform: "none" }}>Close</Button>
                </Stack>
            </Box>
            )}

            {step === "slot-unavailable" && (
            <Box sx={{ textAlign: "center", py: 4 }}>
                <EventBusyIcon color="warning" sx={{ fontSize: 64, mb: 1 }} />
                <Typography variant="h6" sx={{ mb: 1 }}>
                {slotProblem === "expired" ? "This time slot has already passed" : "Someone else booked this time slot"}
                </Typography>
                {confirmedRef.current || onchainTxid ? (
                <Alert severity="warning" sx={{ textAlign: "left", mb: 2 }}>
                    Your payment is confirmed and the lawyer has been notified, but the slot was taken
                    while the payment was in progress. Please pick another time — the lawyer will
                    reschedule you without paying again.
                </Alert>
                ) : (
                <Typography color="text.secondary" sx={{ mb: 2 }}>
                    Please choose another time.
                </Typography>
                )}
                <Button variant="contained" onClick={handleCancel} sx={{ textTransform: "none", fontWeight: 600 }}>
                Pick another time
                </Button>
            </Box>
            )}

        </>
    );

    // Embedded: render as page content so the booking page can show payment as its
    // own steps rather than an overlay. The host page owns the header (it already
    // renders the lawyer identity + step eyebrow, fed by onStepChange), so this
    // deliberately contributes no title or close affordance.
    if (embedded) return <Box>{body}</Box>;

    return (
    // Full screen on a phone: a QR code and a full invoice string do not survive being
    // margined down to ~296px, and this is the one flow where unreadable means unpayable.
    <Dialog
        open={isOpen}
        onClose={handleClose}
        maxWidth={maxWidth}
        fullWidth
        fullScreen={isNarrow}
        slotProps={{ paper: { sx: { borderRadius: isNarrow ? 0 : 3 } } }}
    >
        <DialogTitle sx={{ pr: 6, pb: 1 }}>
            <Typography variant="overline" color="primary.main" sx={{ display: "block", lineHeight: 1.6 }}>
                {stepEyebrow}
            </Typography>
            <Typography variant="h5" sx={{ fontWeight: 600 }}>{title}</Typography>
            <IconButton onClick={handleClose} sx={{ position: "absolute", right: 8, top: 8 }}>
            <CloseIcon />
            </IconButton>
        </DialogTitle>
        <DialogContent>{body}</DialogContent>
    </Dialog>
  );
}
