# Move the site and email to inninglink.com

Date: 2026-12-29. Status as of 2026-12-31: the owner confirms the Render and mail domains are active and the platform admin signs in at `chance@inninglink.com`. Public health endpoints on both www domains return 200, the live site name is InningLink, and the live auth callback targets the new domain. The browser redirect and remaining application email changes are implemented in the follow-up PR; deployment and delivery checks are still pending.

**Goal:** the site runs at `https://www.inninglink.com` and mail comes from `@inninglink.com`, while old links, installed phone apps and mail to the old addresses keep working.

**You** = needs your login, a payment or a password. **Claude** = code, or a production change you approve at the time.

## How it is wired today (checked 2026-12-29)

| Piece | Today |
|---|---|
| Site | Render service `baseballcoachesapp.onrender.com`; `diamondos.app` redirects to `www.diamondos.app` |
| Old domain DNS | GoDaddy |
| Mailboxes | Zoho Mail on `diamondos.app` |
| Lead and registration email | Resend, sent from `noreply@diamondos.app`; leads go to `sales@diamondos.app` |
| Sign-in and invitation email | Supabase Auth; its sender and templates are set in the Supabase dashboard (not checked) |
| Scheduled jobs | Vault `job_web_base_url` = `https://www.diamondos.app` |
| Phone app | Web address fixed when a build is made (`EXPO_PUBLIC_API_BASE_URL`; its current value on EAS was not readable from here) |
| New domain DNS | GoDaddy, default parking page, no mailboxes, a default DMARC record with `p=quarantine` |
| Data | One account uses a `@diamondos.app` address (the platform admin). No pending invitations, and no messages or announcements link to the old domain |

## Rules for the move

1. **Never redirect `/api/*` on either domain.** Installed apps send signed-in requests there, and a redirect to another host can drop the sign-in header. Games could then fail to finalize.
2. **One address is canonical at any time, and pages on every other address we own redirect to it, in both directions.** The canonical address is `NEXT_PUBLIC_APP_URL`. `/auth/callback` uses up a one-time token and sets the session cookie on the host that received it, then sends people to the canonical address. If those differ, they land signed out with a spent link. So the redirect has to happen before the callback runs, for old links after the switch and for new links after a rollback.
3. **Don't send from the new domain until Resend and Zoho both show it verified.**
4. **Keep `diamondos.app` registered and its mail working** for as long as any app build made before the move is in use, and at least a year.

Expect everyone on the web to sign in once more, because sessions don't carry across domains. Theme choices reset too. The phone app stays signed in. Current web magic link, invite, player signup, and password recovery flows use server-issued email links without a browser PKCE verifier. A legacy code-based callback can only exchange its code if its verifier cookie is present on the canonical host; otherwise it offers a fresh sign-in link. The removed Google sign-in flow is not currently an entry point.

## Phase 0: decisions (You)

- [ ] Confirm `inninglink.com` is in your GoDaddy account. Say whether `inninglink.app` is yours; if so, forward it to `https://www.inninglink.com`.
- [ ] Confirm the name is cleared for use before paying for artwork or changing store listings.
- [ ] Pick addresses. Proposed: `chance@`, `sales@`, `support@`, `admin@`, `noreply@inninglink.com`.

## Phase 1: prepare (nothing users see changes)

**Web host (You)**
- [ ] Render → the web service → Custom Domains: add `www.inninglink.com` and `inninglink.com`. Keep both old domains.
- [ ] GoDaddy → `inninglink.com`: remove the parking `A` records, then add the records Render shows.
- [ ] Wait until Render shows both as verified with a certificate.

**Mail (You)**
- [ ] Zoho Mail: check your plan allows a second domain, add `inninglink.com` and verify it. Prefer a domain alias, so the same mailboxes receive both. Add Zoho's MX, SPF and DKIM records.
- [ ] Resend: add `inninglink.com` and its records. Check whether your plan allows a second domain, since the old one has to stay until Phase 3 is done.
- [ ] Replace GoDaddy's default DMARC record: `v=DMARC1; p=none; rua=mailto:admin@inninglink.com`. Tighten it after a few weeks of clean reports.
- [ ] Send a test to and from a new address, and check it arrives outside spam.

**Allow lists (You)**
- [ ] Supabase → Authentication → URL Configuration: add `https://www.inninglink.com/**` to the redirect URLs. Keep the old ones and `baseballcoaches://auth-callback`.
- [ ] Google Cloud: add `https://www.inninglink.com/*` to the referrers of the browser Maps key.

**Check (Claude)**
- [ ] `https://www.inninglink.com/api/health` answers with a valid certificate, and `inninglink.com` leads to `www`. Pages on the new domain redirect to `www.diamondos.app` once PR B is deployed and until switch day, which is expected.

## Phase 2: code (Claude, two pull requests)

**PR A: the InningLink rename** ([#397](https://github.com/chanced58/diamondos/pull/397)). It doesn't depend on the domain. Rename the text in the [About page PR](https://github.com/chanced58/diamondos/pull/396) as well.

Rollout, when it merges:
- [ ] **Claude, with your OK:** apply migration `20270102000000` and redeploy `team-calendar-ics`.
- [ ] **You:** update the sign-in and invitation emails in the Supabase dashboard. Supabase sends these from its own settings, so merging the code doesn't change them.
  - Authentication → Emails → SMTP Settings: sender name `InningLink`. **Keep the current sender address.**
  - Authentication → Emails → Templates: replace the old name in the subject and body of every template (magic link, invitation, password reset, and any others in use). `docs/auth/magic-link-email-template.md` has the wording. **Keep the links as they are**: `{{ .SiteURL }}`, `{{ .TokenHash }}` and the callback path don't change here.
- [ ] **You:** send yourself a magic link, an invitation and a password reset. Check that the sender, subject and body say InningLink, and that each link still signs you in.

**PR B: the domain**
- [ ] Canonical-address redirect in `apps/web/src/middleware.ts`, with the rule in its own tested file. The owned hosts are `diamondos.app`, `www.diamondos.app`, `inninglink.com` and `www.inninglink.com`. For a `GET` or `HEAD` request whose `Host` is an owned host other than the one in `getAppOrigin()`, redirect to the same path and query there. It must run before the Supabase session refresh and before `/auth/callback`. Skip `/api/*` and static files. Do nothing when `getAppOrigin()` isn't an owned host (local, preview) or the `Host` isn't one (the `onrender.com` address). Use a temporary redirect (307), since the direction can change.
- [ ] Tests, each run with the old and then the new address as canonical:
  - path and query are kept; `/api/*`, `POST` and unknown hosts are untouched; the canonical host never redirects, so there is no loop
  - **after the switch:** a `www.diamondos.app/auth/callback?token_hash=…` link redirects to the new domain with its token unused
  - **after a rollback:** magic link, invitation and recovery links issued on `www.inninglink.com` redirect to `www.diamondos.app` with their full query, and `verifyOtp` isn't called on the first host
- [ ] One shared file for the sales, support and sender addresses, used by `api/leads/route.ts`, `registration-email.ts` and the About page.
- [ ] `admin/setup`: change the hardcoded admin address. Merge it only alongside the login change in Phase 3, because that page's cleanup finds the account to keep by this address. Until then, don't run it.
- [ ] Update `CLAUDE.md`, the production runbook and the email template guide.

## Phase 3: switch day (about one sitting, away from game times)

PR B's redirect must already be deployed. Do these in order.

1. [ ] **You:** Render → set `NEXT_PUBLIC_APP_URL` (and `APP_URL`, if set) to `https://www.inninglink.com`, then rebuild. This value is built in, so a restart alone isn't enough. It also turns the redirect around to point at the new domain.
2. [ ] **You:** Supabase → Site URL → `https://www.inninglink.com`. Change the sender address to the new domain (its name and the templates already say InningLink from PR A).
3. [ ] **You:** Supabase edge function secret `APP_URL` → the new address, if it is set.
4. [ ] **Claude, with your OK:** Vault `job_web_base_url` → the new address.
5. [ ] **Claude:** merge the new email addresses (needs Phase 1 mail verified).
6. [ ] **You:** change the platform admin's login email to the new address, and confirm you can sign in before closing the old session.

**Check straight after**
- [ ] Sign in with a password, a magic link and a password reset.
- [ ] An invitation email links to the new domain and joins the right team.
- [ ] An old link such as `www.diamondos.app/l/<league>` opens the same page on the new domain.
- [ ] An already installed phone app loads Home and finalizes a test game.
- [ ] A contact form entry arrives at the new sales address.
- [ ] A venue search on the web shows the map.
- [ ] `/admin/status` shows the next scheduled jobs succeeding, and `/admin/errors` has nothing new.

**If something goes wrong, roll back:**
1. [ ] **You:** Render → `NEXT_PUBLIC_APP_URL` (and `APP_URL`, if set) back to `https://www.diamondos.app`, then rebuild. The redirect turns around with it.
2. [ ] **You:** Supabase → Site URL back to `https://www.diamondos.app`. Put the sender address back if mail is the problem.
3. [ ] **You:** Supabase edge function secret `APP_URL` back to `https://www.diamondos.app`, if it was changed.
4. [ ] **Claude, with your OK:** Vault `job_web_base_url` back to `https://www.diamondos.app`.
5. [ ] Keep `inninglink.com` attached in Render and in Supabase's redirect URLs, so links already sent keep working.
6. [ ] Check that a magic link and a password reset **sent before the rollback**, on the new domain, still sign you in on the old one. Then check a freshly sent link, and that a scheduled job succeeds.

If the new domain itself is down (DNS or certificate), links already sent to it can't be rescued. Those people need to request a new one.

## Phase 4: phone app 1.4.0

- [ ] **You or Claude:** set `EXPO_PUBLIC_API_BASE_URL` to `https://www.inninglink.com` in the EAS `production` environment.
- [x] New icon, splash and notification artwork (in PR A), so one build carries the name, logo and address.
- [ ] **Claude, with your OK:** build iOS and Android.
- [ ] Test the 1.4.0 build: sign in, sync, score and finalize a game, and tap a notification.
- [ ] **You:** update the store listings: name, support and privacy links, and screenshots.

## Phase 5: afterwards

- [ ] After about two weeks without problems, make the redirect permanent (308). Browsers remember it, so rolling back is no longer safe after this.
- [ ] Raise `MIN_SUPPORTED_MOBILE_VERSION` once 1.4.0 is available to everyone.
- [ ] Update the address with vendors: MaxPreps, Google, Apple, Expo and Zoho.
- [ ] Optional: rename the GitHub repository and the Render and Supabase projects. Users never see them.
- [ ] Keep the old domain on auto-renew.

## Not included

Payments, new artwork, and hidden identifiers that keep an old name on purpose (`CLAUDE.md`).
