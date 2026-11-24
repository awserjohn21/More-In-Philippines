// Shared fixtures for the XBTPay payment tests: the mocked paywall, and the paywall's JSON
// shapes from PR 4 (docs/XBTPAY.md), so the tests fail if the screen stops reading them.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ThemeProvider } from "@mui/material";

import PaymentModal from "../components/Client/Calendar/PaymentModal";
import { lightTheme } from "../theme";

export const START = new Date("2026-10-01T09:00:00Z");
export const END = new Date("2026-10-01T09:50:00Z");

export const XBTPAY_INVOICE = {
  id: 11,
  mode: "xbtpay",
  address: "xbt1qlawyeraddress",
  amount_sats: 50000,
  amount_btc: "0.00050000",
  fee_sats: 50000,
  bip21: "bitcoin:xbt1qlawyeraddress?amount=0.00050000",
  qr_svg: '<svg data-testid="chain-qr"><rect/><path/></svg>',
  bolt11: "lnxbt1bolt11invoice",
  lightning_uri: "lightning:lnxbt1bolt11invoice",
  lightning_qr_svg: '<svg data-testid="ln-qr"><rect/><path/></svg>',
  checkout_url: "https://xbtpay.example/i/abc",
  expires_at: "2026-10-02T09:00:00Z",
};

export const STATIC_INVOICE = {
  id: 12,
  mode: "static",
  address: "xbt1qstaticaddress",
  amount_sats: 49993,
  amount_btc: "0.00049993",
  fee_sats: 50000,
  bip21: "bitcoin:xbt1qstaticaddress?amount=0.00049993",
  qr_svg: '<svg data-testid="static-qr"><rect/><path/></svg>',
  checkout_url: "",
  expires_at: "2026-10-02T09:00:00Z",
};

export const json = (body: unknown, ok = true) =>
  Promise.resolve({ ok, json: () => Promise.resolve(body) });

export function renderModal(over: Record<string, unknown> = {}) {
  return render(
    <ThemeProvider theme={lightTheme}>
      <PaymentModal
        embedded
        isOpen
        onClose={() => {}}
        lawyerId="7"
        selectedDate={START}
        timeSlotDisplay="9:00 AM – 9:50 AM"
        slotStartTime={START}
        slotEndTime={END}
        {...over}
      />
    </ThemeProvider>,
  );
}

/** Continue stays on screen greyed out until the lawyer's options load, so wait for it to open. */
export async function clickContinue() {
  await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
}
