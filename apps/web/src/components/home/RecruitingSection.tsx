import type { JSX } from 'react';
import Link from 'next/link';
import { DEMO_PLAYER } from '@/app/demo/player-profile/mock-data';
import { BrandMark } from '@/components/ui/BrandMark';
import styles from './home-page.module.css';

export function RecruitingSection({ siteName }: { siteName: string }): JSX.Element {
  return (
    <section id="player-profiles" aria-labelledby="recruiting-heading" className={`${styles.recruiting} ${styles.anchor}`}>
      <div>
        <div className={`eyebrow ${styles['accent-text']}`}>Player tracking &amp; profiles</div>
        <h2 className="display" id="recruiting-heading">Every season counts. Built for recruiting.</h2>
        <p className={styles['recruit-intro']}>
          Give every athlete a career record that follows them across teams and seasons. {siteName} brings game
          stats, player development, and recruiting information together in one player-owned profile.
        </p>
        <div className={styles['recruit-feature']}>
          <span className={styles['recruit-diamond']} aria-hidden="true" />
          <div>
            <strong>A complete career history</strong>
            <p>Batting and pitching stats accumulate as coaches score games, wherever the player takes the field.</p>
          </div>
        </div>
        <div className={styles['recruit-feature']}>
          <span className={styles['recruit-diamond']} aria-hidden="true" />
          <div>
            <strong>Everything recruiters need</strong>
            <p>
              Showcase career and season stats, athletic measurables, highlight videos, academics, and coach
              recommendations in one shareable profile.
            </p>
          </div>
        </div>
        <div className={styles['recruit-actions']}>
          <Link href="/demo/player-profile" className={`btn btn-lg ${styles['primary-button']}`}>
            See a sample profile
          </Link>
          <Link href="/pricing#player-pro" className={`btn btn-lg ${styles['secondary-button']}`}>
            Explore Player Pro
          </Link>
        </div>
        <p className={styles['recruit-note']}>
          Public recruiting profiles are included with Player Pro, available individually or through a team,
          league, or organization.
        </p>
      </div>
      <SampleProfileCard />
    </section>
  );
}

/** Uses the same fictional player as the full public profile demo. */
function SampleProfileCard(): JSX.Element {
  const player = DEMO_PLAYER;
  const fastball = player.pitchTypes.find((pitch) => pitch.pitchType === 'Fastball');
  return (
    <div className={styles['profile-preview']} aria-label="Sample player recruiting profile">
      <header className={styles['profile-header']}>
        <div className={styles['profile-identity']}>
          <span className={`display ${styles['profile-number']}`} aria-hidden="true">{player.jerseyNumber}</span>
          <div>
            <div className={styles['profile-kicker']}>Sample player profile</div>
            <h3 className="display">{player.firstName} {player.lastName}</h3>
            <p className={styles['profile-position']}>{player.position} · Class of {player.gradYear}</p>
          </div>
        </div>
        <div className={styles['profile-school']}>
          {player.school} · {player.hometown}
          <span>{player.commitmentStatus}</span>
        </div>
      </header>
      <div className={styles['profile-body']}>
        <div className={styles['profile-subhead']}>
          <strong>Career overview</strong>
          <span>{player.seasons.length} seasons · {player.careerBatting.games} games</span>
        </div>
        <dl className={styles['profile-metrics']} aria-label="Career statistics">
          <div><dt>AVG</dt><dd className="display">{player.careerBatting.avg}</dd></div>
          <div><dt>OPS</dt><dd className="display">{player.careerBatting.ops}</dd></div>
          <div><dt>ERA</dt><dd className="display">{player.careerPitching.era}</dd></div>
          <div>
            <dt>Top fastball</dt>
            <dd className="display">{fastball?.topMph ?? '—'}<span className={styles.unit}> mph</span></dd>
          </div>
        </dl>
        <div className={`${styles['profile-subhead']} ${styles['season-header']}`}>
          <strong>Season history</strong>
          <span>Batting avg.</span>
        </div>
        <ul>
          {player.seasons.map((season) => (
            <li key={season.key} className={styles['season-row']}>
              <span className={`mono ${styles['season-year']}`}>{season.seasonName.slice(0, 4)}</span>
              <div>
                <strong className="font-semibold">{season.teamName}</strong>
                <small>{season.seasonName}</small>
              </div>
              <strong className="mono">{season.batting?.avg ?? '—'}</strong>
            </li>
          ))}
        </ul>
        <div className={styles['profile-footer']}>
          <BrandMark size={20} /> Player-owned career record
        </div>
      </div>
    </div>
  );
}
