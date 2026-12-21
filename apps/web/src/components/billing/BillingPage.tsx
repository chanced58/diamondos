'use client';

import type { JSX, ReactNode } from 'react';
import { useState } from 'react';
import Link from 'next/link';
import { SubscriptionTier, buildBill, type BillingPeriod } from '@baseball/shared';
import { Badge } from '@/components/ui/Badge';
import type { BillingPageData, BillingTeamLine } from '@/lib/services/billing/load-billing';
import { PLAN_LABEL, contactHref, countOf, formatCents, perPeriod } from '@/lib/billing/format';
import { canChangePlan, planOffers, playerProfilesOffer, type PlanOffer } from '@/lib/billing/plan-offers';
import { reviewHref } from '@/lib/billing/review-link';
import { BillLines } from './BillLines';
import { CARD, PRIMARY_BUTTON, SECONDARY_BUTTON, SECTION_HEADING, TEXT_LINK } from './billing-styles';

interface BillingPageProps {
  data: BillingPageData;
  /** This page's own path; the review step is below it. */
  basePath: string;
  backHref: string;
  backLabel: string;
}

const PERIODS: ReadonlyArray<{ value: BillingPeriod; label: string }> = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly' },
];

// Trials are entered as a date, stored as its midnight in UTC.
const trialDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' });

/** A team's or organization's plan, what it costs and what it could change to. */
export function BillingPage({ data, basePath, backHref, backLabel }: BillingPageProps): JSX.Element {
  const [period, setPeriod] = useState<BillingPeriod>(data.current.period);
  const { owner, readOnly } = data;
  const plans = planOffers(data, period);

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 sm:p-8">
      <header>
        <Link href={backHref} className={`text-sm ${TEXT_LINK}`}>
          ← {backLabel}
        </Link>
        <h1 className="mt-2 text-2xl font-bold text-gray-900">Billing</h1>
        <p className="break-words text-gray-500">{owner.name}</p>
      </header>

      {readOnly && (
        <p role="note" className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
          You&apos;re viewing this as a platform admin, so you can look but not change the plan here.
        </p>
      )}

      <YourPlan data={data} basePath={basePath} />

      {plans.length > 0 && (
        <Section id="change-plan" title={canChangePlan(data) ? 'Change plan' : 'Plans'}>
          <PeriodChoice period={period} onChange={setPeriod} />
          <ul className="grid gap-4 lg:grid-cols-3">
            {plans.map(({ tier, offer }) => (
              <PlanCard key={tier} data={data} tier={tier} offer={offer} period={period} basePath={basePath} />
            ))}
          </ul>
        </Section>
      )}

      <PlayerProfiles data={data} period={period} basePath={basePath} />
      {owner.type === 'organization' && <Teams teams={data.teams} />}
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }): JSX.Element {
  return (
    <section aria-labelledby={id} className={`${CARD} space-y-4`}>
      <h2 id={id} className={SECTION_HEADING}>
        {title}
      </h2>
      {children}
    </section>
  );
}

function YourPlan({ data, basePath }: { data: BillingPageData; basePath: string }): JSX.Element {
  const { current, readOnly, state } = data;
  return (
    <Section id="your-plan" title="Your plan">
      <p className="text-xl font-bold text-gray-900">
        {PLAN_LABEL[current.tier]}
        {current.playerProfiles && <span className="text-base font-medium text-gray-600"> with player profiles</span>}
      </p>
      <PlanState data={data} />
      {state.kind === 'held_back' && state.canUseLeaguePlan && (
        <Link
          href={reviewHref(basePath, { ...current, tier: SubscriptionTier.FREE })}
          className={readOnly ? SECONDARY_BUTTON : PRIMARY_BUTTON}
        >
          {readOnly ? `See what changes on ${state.by}'s plan` : `Use ${state.by}'s plan`}
        </Link>
      )}
    </Section>
  );
}

/** Where the plan comes from, or what stands in the way of changing it. */
function PlanState({ data }: { data: BillingPageData }): JSX.Element {
  const { current, readOnly, state } = data;
  const contact = readOnly ? 'Contact us' : <Link href="/contact" className={TEXT_LINK}>Contact us</Link>;
  const text = 'text-sm text-gray-700';
  switch (state.kind) {
    case 'free':
      return <p className={text}>You&apos;re on the Free plan.</p>;
    case 'managed':
      return <p className={text}>This plan is managed by DiamondOS. {contact} to change it.</p>;
    case 'trial':
      return (
        <p className={text}>
          You&apos;re on a trial.
          {state.endsAt && ` Trial end date: ${trialDate.format(new Date(state.endsAt))}.`} A paid plan replaces the
          trial.
        </p>
      );
    case 'covered':
      return <p className={text}>Your plan comes from {state.by}, which pays for it.</p>;
    case 'held_back':
      return (
        <p className={text}>
          {state.by} already gives you {PLAN_LABEL[state.tier]}. Your own {PLAN_LABEL[current.tier]} plan is holding you
          back.
          {!state.canUseLeaguePlan && <> {contact} to switch to {state.by}&apos;s plan.</>}
        </p>
      );
  }
}

function PeriodChoice({
  period,
  onChange,
}: {
  period: BillingPeriod;
  onChange: (period: BillingPeriod) => void;
}): JSX.Element {
  return (
    <fieldset>
      <legend className="sr-only">Show prices by</legend>
      <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-gray-700">
        {PERIODS.map(({ value, label }) => (
          <label key={value} className="flex items-center gap-2">
            <input
              type="radio"
              name="billing-period"
              value={value}
              checked={period === value}
              onChange={() => onChange(value)}
              className="h-4 w-4 border-gray-300 text-brand-700 focus:ring-brand-500"
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function OfferLink({ offer, basePath }: { offer: PlanOffer; basePath: string }): JSX.Element {
  return (
    <Link href={reviewHref(basePath, offer.to)} className={SECONDARY_BUTTON}>
      {offer.label}
      <span className="sr-only">{` ${offer.about}`}</span>
    </Link>
  );
}

function PlanCard({
  data,
  tier,
  offer,
  period,
  basePath,
}: {
  data: BillingPageData;
  tier: SubscriptionTier;
  offer: PlanOffer | null;
  period: BillingPeriod;
  basePath: string;
}): JSX.Element {
  const { current, state } = data;
  const isCurrent = tier === current.tier;
  const priced = data.prices.perTeam[tier] !== null;
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-lg border border-gray-200 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold text-gray-900">{PLAN_LABEL[tier]}</h3>
        {isCurrent && <Badge>Current plan</Badge>}
      </div>
      {isCurrent && state.kind === 'covered' ? (
        <p className="text-sm text-gray-600">Paid for by {state.by}</p>
      ) : (
        <PlanPrice data={data} tier={tier} period={period} />
      )}
      {offer && (
        <div className="mt-auto">
          {priced || !canChangePlan(data) ? (
            <OfferLink offer={offer} basePath={basePath} />
          ) : (
            <Link href={contactHref(tier)} className={SECONDARY_BUTTON}>
              Contact us<span className="sr-only">{` about ${PLAN_LABEL[tier]}`}</span>
            </Link>
          )}
        </div>
      )}
    </li>
  );
}

/** The price of a team, and what it comes to with the plan's review link. */
function PlanPrice({
  data,
  tier,
  period,
}: {
  data: BillingPageData;
  tier: SubscriptionTier;
  period: BillingPeriod;
}): JSX.Element {
  if (tier === SubscriptionTier.FREE) return <p className="text-sm text-gray-600">$0</p>;
  const { current, owner, players, prices, teams } = data;
  const bill = buildBill({ tier, period, playerProfiles: current.playerProfiles }, teams.counted, players, prices);
  if (!bill) return <p className="text-sm text-gray-600">No price set yet</p>;
  return (
    <>
      <p className="text-sm text-gray-600">{`${formatCents(bill.lines[0].unitCents)} per team, ${perPeriod(period)}`}</p>
      {(owner.type === 'organization' || bill.lines.length > 1) && <BillLines bill={bill} period={period} />}
    </>
  );
}

function PlayerProfiles({
  data,
  period,
  basePath,
}: {
  data: BillingPageData;
  period: BillingPeriod;
  basePath: string;
}): JSX.Element {
  const { players, prices } = data;
  const offer = playerProfilesOffer(data, period);
  const unitCents = prices.perPlayer === null ? null : prices.perPlayer * (period === 'yearly' ? 12 : 1);
  return (
    <Section id="player-profiles" title="Player profiles">
      <div className="space-y-1 text-sm text-gray-700">
        <p>Player Pro for every player with a login: a recruiting page with career stats, highlights and photos. Needs the Pro plan.</p>
        <p>
          {unitCents !== null && `${formatCents(unitCents)} per player, ${perPeriod(period)}. `}
          {players === 0 ? 'No players have a login yet.' : `${countOf(players, 'player')} with a login now.`}
        </p>
      </div>
      {offer && unitCents !== null && <OfferLink offer={offer} basePath={basePath} />}
    </Section>
  );
}

function reasonNotCounted(team: BillingTeamLine): string {
  return team.reason === 'league_plan'
    ? `Not counted: ${team.leagueName} pays for its own plan`
    : 'Not counted: has a plan of its own';
}

function Teams({ teams: { counted, list } }: { teams: BillingPageData['teams'] }): JSX.Element {
  const leagues = [...new Set(list.map((team) => team.leagueName))];
  return (
    <Section id="teams" title="Teams">
      <p className="text-sm text-gray-700">
        {counted === 0
          ? 'No teams count toward the bill. A paid plan is billed for at least one team.'
          : `${countOf(counted, 'team')} ${counted === 1 ? 'counts' : 'count'} toward the bill.`}
      </p>
      {leagues.map((league) => (
        <div key={league}>
          <h3 className="break-words text-sm font-semibold text-gray-900">{league}</h3>
          <ul className="mt-1 divide-y divide-gray-100">
            {list
              .filter((team) => team.leagueName === league)
              .map((team) => (
                <li key={team.id} className="flex flex-wrap justify-between gap-x-4 py-1.5 text-sm text-gray-700">
                  <span className="min-w-0 break-words">{team.name}</span>
                  {!team.counted && <span className="text-gray-500">{reasonNotCounted(team)}</span>}
                </li>
              ))}
          </ul>
        </div>
      ))}
    </Section>
  );
}
