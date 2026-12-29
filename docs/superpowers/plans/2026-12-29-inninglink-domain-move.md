# Move the site and email to inninglink.com

Date: 2026-12-29. Status: plan for review; nothing here has been done.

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

1. **Never redirect `/api/*` on the old domain.** Installed apps send signed-in requests there, and a redirect to another host can drop the sign-in header. Games could then fail to finalize.
2. **Redirect pages, including `/auth/*`, in the same deploy that changes `NEXT_PUBLIC_APP_URL`.** `/auth/callback` sends people on to that address, so without the redirect the session cookie would be set on the old domain and they would land signed out on the new one.
3. **Don't send from the new domain until Resend and Zoho both show it verified.**
4. **Keep `diamondos.app` registered and its mail working** for as long as any app build made before the move is in use, and at least a year.

Expect everyone on the web to sign in once more, because sessions don't carry across domains. Theme choices reset too. The phone app stays signed in.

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
- [ ] `https://www.inninglink.com` serves the site with a valid certificate, and `inninglink.com` leads to `www`.

## Phase 2: code (Claude, two pull requests)

**PR A: the InningLink rename** (this branch, already committed). Apply migration `20270102000000` with it. It doesn't depend on the domain. Rename the text in the [About page PR](https://github.com/chanced58/diamondos/pull/396) as well.

**PR B: the domain**
- [ ] Old-domain redirect in `apps/web/src/middleware.ts`, with the rule in its own tested file. For `GET` and `HEAD` requests whose `Host` is `diamondos.app` or `www.diamondos.app`, redirect to the same path and query on `getAppOrigin()`. Skip `/api/*` and static files. Do nothing while `getAppOrigin()` is still an old host, so it is safe to deploy early. Use a temporary redirect (307) first.
- [ ] Tests: path and query kept, `/api/*` untouched, `POST` untouched, `/auth/callback` redirected with its token, no redirect loop, nothing happens before the switch.
- [ ] One shared file for the sales, support and sender addresses, used by `api/leads/route.ts`, `registration-email.ts` and the About page.
- [ ] `admin/setup`: change the hardcoded admin address. Merge it only alongside the login change in Phase 3, because that page's cleanup finds the account to keep by this address. Until then, don't run it.
- [ ] Update `CLAUDE.md`, the production runbook and the email template guide.

## Phase 3: switch day (about one sitting, away from game times)

Do these in order.

1. [ ] **You:** Render → set `NEXT_PUBLIC_APP_URL` (and `APP_URL`, if set) to `https://www.inninglink.com`, then rebuild. This value is built in, so a restart alone isn't enough. It also turns on the redirect.
2. [ ] **You:** Supabase → Site URL → `https://www.inninglink.com`. Check the email templates and sender say InningLink, with the sender on the new domain.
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

**If something goes wrong:** set `NEXT_PUBLIC_APP_URL` and the Supabase Site URL back and rebuild. That also turns the redirect off. The old domain is still attached, and temporary redirects aren't remembered by browsers for long.

## Phase 4: phone app 1.4.0

- [ ] **You or Claude:** set `EXPO_PUBLIC_API_BASE_URL` to `https://www.inninglink.com` in the EAS `production` environment.
- [ ] **You:** supply the new icon, splash and notification artwork first, so one build carries the name, logo and address.
- [ ] **Claude, with your OK:** if artwork changes the native record, re-record it, then build iOS and Android.
- [ ] Test the 1.4.0 build: sign in, sync, score and finalize a game, and tap a notification.
- [ ] **You:** update the store listings: name, support and privacy links, and screenshots.

## Phase 5: afterwards

- [ ] After about two weeks without problems, make the redirect permanent (308).
- [ ] Raise `MIN_SUPPORTED_MOBILE_VERSION` once 1.4.0 is available to everyone.
- [ ] Update the address with vendors: MaxPreps, Google, Apple, Expo and Zoho.
- [ ] Optional: rename the GitHub repository and the Render and Supabase projects. Users never see them.
- [ ] Keep the old domain on auto-renew.

## Not included

Payments, new artwork, and hidden identifiers that keep an old name on purpose (`CLAUDE.md`).
