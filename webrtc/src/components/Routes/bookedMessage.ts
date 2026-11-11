// The sentence a client reads on the done screen after booking a consultation in the phone app.

/** When, with whom, and where to find it again. */
export function bookedMessage(date: Date, slot: string, lawyerName: string): string {
  const day = date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  return `${day} · ${slot} with Atty. ${lawyerName}. It's in your Consultations; you'll join the call from there.`;
}
