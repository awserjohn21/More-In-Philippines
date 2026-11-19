// The sentence a client reads on the done screen after booking a consultation in the phone app.

/** When, with whom, and where to find it again. */
export function bookedMessage(date: Date, slot: string, lawyerName: string): string {
  const day = date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  return `${day} · ${slot} with Atty. ${lawyerName}. It's in your Consultations; you'll join the call from there.`;
}

/** What the done screen shows for a booking: after a Bitcoin payment, who, when and what was
 * paid as rows; otherwise the one sentence. */
export function bookedState(
  date: Date | null,
  slot: string,
  lawyerName: string,
  paid?: { amountSats: number | null; paidVia: "onchain" | "lightning" | null },
) {
  const notice = "You're booked.";
  if (!paid || !date) {
    return { title: "You're booked", message: date ? bookedMessage(date, slot, lawyerName) : undefined, notice };
  }
  const day = date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const how = paid.paidVia === "lightning" ? "Lightning" : "On-chain";
  return {
    title: "You're booked",
    message: "A receipt has been sent and your consultation is on the calendar.",
    notice,
    rows: [
      { label: "With", value: lawyerName },
      { label: "When", value: `${day} · ${slot}` },
      ...(paid.amountSats != null ? [{ label: "Paid", value: `${paid.amountSats.toLocaleString()} sats · ${how}` }] : []),
    ],
  };
}
