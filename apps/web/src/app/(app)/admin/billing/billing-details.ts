type EntityType = 'team' | 'league' | 'organization' | 'player';

function dollarsToCents(value: string | null): number | null {
  if (!value) return null;
  const parsed = parseFloat(value);
  return Number.isNaN(parsed) ? null : Math.round(parsed * 100);
}

/** Grace days as typed: blank leaves the stored value; anything else goes to validation as a number. */
function graceDays(value: FormDataEntryValue | null): number | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  return text === '' ? undefined : Number(text);
}

export interface BillingDetails {
  billingContactName: string | null;
  billingContactEmail: string | null;
  trialStartsAt: string | null;
  trialEndsAt: string | null;
  startsAt: string | null;
  endsAt: string | null;
  monthlyPriceCents: number | null;
  notes: string | null;
  includesPlayerPro?: boolean;
  playerProGraceDays?: number;
}

/**
 * The plan fields both Billing forms edit. Every billing field is sent, so a
 * cleared one clears. Team, league and organization plans also carry the
 * roster Player Pro add-on (an unchecked box sends false and keeps the typed
 * grace days); player plans never do.
 */
export function billingDetails(formData: FormData, entityType: EntityType): BillingDetails {
  const text = (key: string) => ((formData.get(key) as string | null) ?? '').trim() || null;
  const details: BillingDetails = {
    billingContactName: text('billingContactName'),
    billingContactEmail: text('billingContactEmail'),
    trialStartsAt: text('trialStartsAt'),
    trialEndsAt: text('trialEndsAt'),
    startsAt: text('startsAt'),
    endsAt: text('endsAt'),
    monthlyPriceCents: dollarsToCents(formData.get('monthlyPriceDollars') as string | null),
    notes: text('notes'),
  };
  if (entityType === 'player') return details;

  const grace = graceDays(formData.get('playerProGraceDays'));
  return {
    ...details,
    includesPlayerPro: formData.get('includesPlayerPro') === 'on',
    ...(grace === undefined ? {} : { playerProGraceDays: grace }),
  };
}
