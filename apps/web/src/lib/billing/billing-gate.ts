/** The Billing page opens to everyone only when the server variable says "true"; platform admins always open it. */
export function isBillingPageOpen(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.BILLING_PAGE_ENABLED === 'true';
}
