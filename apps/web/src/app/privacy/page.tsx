import type { Metadata } from 'next';
import Link from 'next/link';
import { AI_PROVIDER_NAMES } from '@baseball/shared';
import { BrandMark } from '@/components/ui/BrandMark';
import styles from './privacy.module.css';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'How InningLink handles player, family and team information and how to request changes or deletion.',
};

function ContactLink() {
  return <a href="mailto:chance@inninglink.com">chance@inninglink.com</a>;
}

export default function PrivacyPage() {
  return (
    <div className={styles.page}>
      <header>
        <Link href="/" className={styles.brand}>
          <BrandMark size={32} />
          <span className="display">InningLink</span>
        </Link>
      </header>
      <main>
        <p className="eyebrow">Last updated December 31, 2026</p>
        <h1 className="display">Privacy Policy</h1>
        <p>
          First to Third Labs LLC operates InningLink. This policy covers our mobile app and website,
          including team tools, public game pages and recruiting profiles. It also covers players
          listed on a roster who have no account of their own.
        </p>
        <p>
          We do not sell personal information, use it for targeted advertising or share it with data
          brokers. For help with your information or a child’s record, <a href="#choices">see your
          privacy choices</a> or email <ContactLink />.
        </p>

        <h2>Players under 13</h2>
        <p>
          Children under 13 may not create accounts or use InningLink directly. Only adults may enter
          records about these players. Parents, guardians and team officials should enter only what
          they have permission to share. If a child under 13 has used the service directly, please
          contact us so we can investigate and remove the account and personal information as required.
        </p>

        <h2 id="responsibility">Who is responsible for entries</h2>
        <p>
          Users and organizations are responsible for the accuracy of information they enter,
          import or upload to InningLink. They must have the right to provide it and obtain any
          permissions required to share it, including from a parent or guardian when necessary.
          This applies to pitch counts, roster imports, player documents, public posts and information shared
          with AI providers.
        </p>
        <p>
          First to Third Labs LLC does not guarantee that user submissions are accurate or
          complete. To the extent permitted by law, we are not responsible for errors, omissions
          or unauthorized submissions or disclosures by users or organizations. We remain
          responsible for our own handling and protection of personal information under this
          policy and applicable law.
        </p>
        <p>
          <strong>Pitch counts and rest.</strong> A missed pitch, an incorrect entry or a game
          recorded elsewhere can change the rest and availability shown in InningLink. A displayed
          status does not establish eligibility or medical clearance. Coaches and teams must verify
          counts against official records, check pitching across teams and apply the rules for
          their competition before a player pitches or continues pitching. If records disagree,
          resolve the discrepancy with the official scorer or league before relying on the count.
        </p>
        <p>
          If a record is inaccurate or was shared without permission, <a href="#choices">report
          it to us</a> so we can review it.
        </p>

        <h2>Information we collect</h2>
        <p>
          We receive information from you and from people who manage or participate in your team,
          school or league. For example, a coach can import a roster and a scorekeeper can record a play.
        </p>
        <ul>
          <li><strong>Accounts and contacts.</strong> Names, email addresses, phone numbers, login
            information, account IDs, roles, invitations, family and emergency contacts, team memberships
            and acceptance of the <Link href="/terms">Terms of Use</Link> (version, time and platform).</li>
          <li><strong>Player and team records.</strong> Registration answers, gender, age or birth date, school,
            graduation year, academic and recruiting information, measurements, positions, schedules,
            venues, attendance, lineups, scores, statistics and scouting reports.</li>
          <li><strong>Health and fitness.</strong> Injury flags, participation limits, medical release
            forms, fitness results, training workload, pitch counts and rest requirements.</li>
          <li><strong>Content you share.</strong> Messages, announcements, replies, read status,
            coaching notes, practice plans, AI requests and results, photos, videos, waivers, other
            uploaded documents and messages you send to support.</li>
          <li><strong>Technical information.</strong> IP addresses, device and installation IDs,
            notification tokens, device and app versions, feature use, venue searches, request times,
            crashes and errors, including failed syncs. Some records include your account or team ID.</li>
          <li><strong>Website billing.</strong> If you pay for a plan on the website, Stripe processes
            payment details. We receive billing and subscription information, such as plan and payment status.</li>
        </ul>
        <p>
          We use cookies and local storage to keep you signed in and remember settings. The app
          also saves team and game information on the device so you can score offline and sync later.
        </p>

        <h2>How we use information</h2>
        <p>
          We use information to sign you in, check permissions, manage teams and events, deliver
          messages and notifications, calculate statistics and rest reminders, plan practices and
          show results. We also use it to provide requested coaching tools, handle billing and support,
          understand feature use, deliver updates, fix problems and protect accounts.
        </p>

        <h2>Who can see player and team information</h2>
        <p>
          Access depends on roles and sharing settings. Coaches, administrators, players and linked
          families can see information relevant to their team. Game and lineup information may also
          be shared with opponents and league officials. Messages go to the people in the conversation
          or channel. Recipients can copy or forward what they see.
        </p>
        <p>
          Public game and league pages can show player names, team affiliations, results, statistics
          and awards. Published recruiting profiles can include contact details, academic information
          and media. Anyone with a shared link may be able to view or forward it, even if the page is
          unlisted. Copies of public information may remain with others after a page changes.
        </p>

        <h2>Services we use</h2>
        <p>
          We require service providers that receive personal information to protect it to the same
          standard described in this policy.
        </p>
        <ul>
          <li>Render and Supabase help run the website, authenticate users, store files and records
            and sync changes. Email providers deliver invitations, account messages and support replies.</li>
          <li>Expo helps deliver updates and notifications and measure update reliability. Apple
            and Google help route notifications to devices.</li>
          <li>Google Places receives venue searches and related session identifiers to suggest
            addresses and return details for a selected location.</li>
          <li>Stripe processes website payments and manages subscriptions.</li>
        </ul>
        <p>
          We may also disclose information at your direction, when required by law, or when necessary
          to investigate misuse or protect people and the service.
        </p>

        <h2>Optional AI coaching tools</h2>
        <p>
          InningLink uses third-party providers of large language models (LLMs) to draft practice
          plans, summarize practices, suggest drills and prepare scouting reports. We may add or
          replace providers over time. The same privacy requirements apply to every provider we
          use, now and in the future.
        </p>
        <p><strong>Current AI providers</strong> · {AI_PROVIDER_NAMES.join(', ')}</p>
        <p>
          Depending on the tool, we may send your instructions, drill library, team and opponent
          details, player names and IDs, jersey numbers, positions, handedness, attendance, game
          statistics, training priorities and practice notes, including coach-only notes, individual
          assessments and notes players wrote about themselves. Scouting requests include the names
          of all active primary and secondary pitchers on your team and opposing players’ batting side.
          The provider processes this information to generate the requested result.
        </p>
        <p>
          For drill recommendations, InningLink uses recorded injury flags to filter the list of
          drills before sending it to the provider. We do not include the flags in that request.
        </p>
        <p>
          Before you share, review the providers and information shown for that request. You can
          cancel and keep using the rest of InningLink. Permission for one request does not cover
          a new provider or later requests. Continue only if you have permission to share the
          records involved. Leave medical and other sensitive information out of prompts and notes.
        </p>

        <h2>How long we keep records</h2>
        <p>
          We keep information while needed for accounts, team operations and historical records.
          Deleting an account may leave entries in shared game histories, team records and messages
          received by others. We review verified deletion requests and remove or de-identify
          information we no longer need. We may keep limited records for security or legal obligations.
          Backup copies may remain until the backup cycle ends.
        </p>

        <section id="choices" className={styles.choices} aria-labelledby="choices-title">
          <h2 id="choices-title">Your privacy choices</h2>
          <ul>
            <li>Update your profile or make your recruiting profile private. To request that a
              player be excluded from public listings, email <ContactLink /> with the team and
              league name. You can make this request without an account.</li>
            <li>Change camera, photo and notification permissions in device settings. You can
              skip AI features and stop sharing new information with them at any time.</li>
            <li>To request access, correction, account or record deletion, or to withdraw consent,
              email First to Third Labs LLC at <ContactLink />. Parents and guardians can make
              requests for their children, including players without accounts.</li>
          </ul>
          <p>
            Tell us the team name, the account email if you have one, and what you want changed.
            Please leave passwords and medical documents out of your email. We may need to verify
            your identity or authority before acting. We’ll explain if we need to keep any records.
          </p>
        </section>
        <h2>Policy updates</h2>
        <p>We’ll post changes on this page and update the date above. Questions are welcome at <ContactLink />.</p>
      </main>
    </div>
  );
}
