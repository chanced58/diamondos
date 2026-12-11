/**
 * How a registration fee reads everywhere families see it: the public form,
 * the confirmation page and the confirmation email.
 */

/** An amount in dollars and cents: "$75.00". */
export function formatFee(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** A league's fee: "Fee to be announced" when none is set, "No fee" for $0, else "$75.00". */
export function feeLabel(cents: number | null): string {
  if (cents === null) return 'Fee to be announced';
  return cents === 0 ? 'No fee' : formatFee(cents);
}
