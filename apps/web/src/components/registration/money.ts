/** Whole dollars without cents ("$75"), else two decimals ("$75.50"). */
export function formatFee(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;
}

/** A fee as shown beside a league: "No fee" for none or $0. */
export function feeLabel(cents: number | null): string {
  return cents === null || cents === 0 ? 'No fee' : formatFee(cents);
}
