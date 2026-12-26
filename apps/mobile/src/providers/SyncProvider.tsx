import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { syncWithSupabase, getTournamentSyncRejections, getClockHeldEvents, getImportHeldGames, type ImportHeldGame } from '../sync/sync-engine';
import type { ClockHeldEvent } from '../sync/clock-hold';
import type { TournamentSyncRejection } from '../sync/tournament-event-sync';
import { describeSyncError, toSyncError } from '../sync/sync-error';
import { nextSyncDelay, unsyncedEventsClause, IDLE_SYNC_MS } from '../sync/sync-schedule';
import { getSupabaseClient } from '../lib/supabase';
import { flushClientErrors, reportClientError } from '../lib/error-report';
import { database } from '../db';
import type { GameEvent } from '../db/models/GameEvent';

interface SyncContextValue {
  isSyncing: boolean;
  lastSyncedAt: number | null;
  /** A genuine sync failure. Losing connectivity is NOT one — see isOffline. */
  lastSyncError: Error | null;
  /** No usable connection. Expected and safe: writes queue locally. */
  isOffline: boolean;
  pendingEventsCount: number;
  tournamentRejections: TournamentSyncRejection[];
  tournamentRejectionsLoaded: boolean;
  /** Events the server refused for a fast phone clock, waiting on the device. */
  clockHeldEvents: ClockHeldEvent[];
  importHeldGames: ImportHeldGame[];
  triggerSync: () => Promise<void>;
}

const SyncContext = createContext<SyncContextValue>({
  isSyncing: false,
  lastSyncedAt: null,
  lastSyncError: null,
  isOffline: false,
  pendingEventsCount: 0,
  tournamentRejections: [],
  tournamentRejectionsLoaded: false,
  clockHeldEvents: [],
  importHeldGames: [],
  triggerSync: async () => {},
});

/**
 * Was this failure just a missing network, rather than something wrong?
 *
 * Scoring is offline-first: at a field with no signal every sync attempt
 * fails, and that is the design working, not a fault. Treating it as an error
 * puts a red "Sync failed" in front of the scorer mid-game and teaches them to
 * ignore the one indicator that should mean something.
 */
function isConnectivityFailure(error: unknown): boolean {
  const message =
    error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return /network request failed|fetch failed|network error|timeout|offline|Failed to fetch/i.test(
    message,
  );
}

export function useSyncContext() {
  return useContext(SyncContext);
}

/**
 * Provides background sync orchestration.
 * - Triggers an initial sync on mount when online (bootstrap — fresh
 *   installs / new devices hydrate immediately instead of waiting for the
 *   periodic sync)
 * - Triggers one sync when the app returns to the foreground
 * - Triggers sync when network becomes available (was offline → online)
 * - Syncs periodically, only while the app is in the foreground and online:
 *   every 30 seconds while this device has unsynced events or a play from the
 *   last 2 hours, else every 5 minutes. Failed syncs back off (30 s, 1, 2,
 *   then 5 minutes) until one succeeds, the network returns or a sync is
 *   asked for. See sync-schedule.ts.
 * - Exposes a manual triggerSync() for use in the scoring screen after each event
 * - Surfaces sync failures and pending-event counts so the UI can alert the
 *   scorer when events have not yet reached Supabase.
 */
export function SyncProvider({ children }: { children: React.ReactNode }) {
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [lastSyncError, setLastSyncError] = useState<Error | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const [pendingEventsCount, setPendingEventsCount] = useState(0);
  const [tournamentRejections, setTournamentRejections] = useState<TournamentSyncRejection[]>([]);
  const [tournamentRejectionsLoaded, setTournamentRejectionsLoaded] = useState(false);
  const [clockHeldEvents, setClockHeldEvents] = useState<ClockHeldEvent[]>([]);
  const [importHeldGames, setImportHeldGames] = useState<ImportHeldGame[]>([]);
  const wasOfflineRef = useRef(false);
  const runningSyncRef = useRef<Promise<void> | null>(null);
  const followUpRef = useRef<Promise<void> | null>(null);
  const failuresRef = useRef(0);
  const mountedRef = useRef(true);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Bumped by every (re)schedule and cancel, so a wait still being worked out
  // when a newer one starts is dropped instead of adding a second timer.
  const scheduleIdRef = useRef(0);

  /** The periodic sync runs only while mounted and in the foreground. */
  const mayRunPeriodicSync = () => mountedRef.current && AppState.currentState === 'active';

  const cancelNextSync = () => {
    scheduleIdRef.current += 1;
    clearTimeout(timerRef.current);
  };

  /** Restarts the wait for the periodic sync; no timer runs outside the foreground. */
  const scheduleNextSync = async () => {
    cancelNextSync();
    if (!mayRunPeriodicSync()) return;
    const scheduleId = scheduleIdRef.current;
    let delay = IDLE_SYNC_MS;
    try {
      delay = await nextSyncDelay(database, failuresRef.current);
    } catch (error) {
      console.warn('Could not read local events to pace the sync:', error);
    }
    if (scheduleId !== scheduleIdRef.current) return;
    timerRef.current = setTimeout(() => void syncIfOnline(), delay);
  };

  /** Syncs when online and still in the foreground, else only keeps the timer going. */
  const syncIfOnline = async () => {
    const state = await NetInfo.fetch().catch((error) => {
      console.warn('Could not check the connection before a sync:', error);
      return null;
    });
    if (!mayRunPeriodicSync()) return;
    if (state?.isConnected && state.isInternetReachable) await runSync();
    else await scheduleNextSync();
  };

  /** A sync at once with backoff starting over; dropped if one is already running. */
  const syncNow = async () => {
    failuresRef.current = 0;
    await runSync();
  };

  /**
   * A sync someone asked for: a scored play, or a screen that changed something
   * on the server. A running sync may already have read past that change, so a
   * request made meanwhile waits for one follow-up, shared by all of them.
   */
  const triggerSync = async () => {
    if (!runningSyncRef.current) return syncNow();
    followUpRef.current ??= runningSyncRef.current.catch(() => {}).then(() => {
      followUpRef.current = null;
      return mountedRef.current ? syncNow() : undefined;
    });
    return followUpRef.current;
  };

  /** Runs one sync at a time. */
  const runSync = async () => {
    if (runningSyncRef.current) return;
    runningSyncRef.current = performSync().finally(() => {
      runningSyncRef.current = null;
      void scheduleNextSync();
    });
    await runningSyncRef.current;
  };

  const performSync = async () => {
    setIsSyncing(true);

    try {
      const supabase = getSupabaseClient();
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (!user) {
        // getUser returns a server or network failure instead of throwing it,
        // so it has to be told apart from simply being signed out.
        if (userError && userError.name !== 'AuthSessionMissingError') failuresRef.current += 1;
        return;
      }

      await syncWithSupabase();
      failuresRef.current = 0;
      setLastSyncedAt(Date.now());
      setLastSyncError(null);
      setIsOffline(false);
      // Online and authenticated: send any queued error reports. Not awaited,
      // so the sync state above never waits on it; it never rejects.
      void flushClientErrors();
    } catch (error) {
      failuresRef.current += 1;
      // Ask the device before reading the message. The message alone is a
      // poor classifier in both directions: a server-side statement timeout
      // says "timeout" while the device is perfectly online, and a
      // platform-specific offline error may not match the regex at all.
      // NetInfo knows; fall back to the message only when it does not.
      let offline: boolean;
      try {
        const state = await NetInfo.fetch();
        const connected = state.isConnected && state.isInternetReachable;
        offline = connected === null ? isConnectivityFailure(error) : !connected;
      } catch {
        offline = isConnectivityFailure(error);
      }

      if (offline) {
        // Expected while out of signal. Everything stays queued locally and
        // pushes on reconnect, so mark the state, don't raise an error.
        setIsOffline(true);
        setLastSyncError(null);
      } else {
        console.warn('Sync failed:', describeSyncError(error));
        reportClientError('sync.failed', toSyncError(error));
        setLastSyncError(toSyncError(error));
      }
    } finally {
      try {
        setTournamentRejections(await getTournamentSyncRejections());
        setTournamentRejectionsLoaded(true);
      } catch (error) {
        console.warn('Could not load tournament sync rejections:', error);
      }
      setClockHeldEvents(await getClockHeldEvents());
      setImportHeldGames(await getImportHeldGames());
      setIsSyncing(false);
    }
  };

  // Restore rejection guards even when network-gated bootstrap sync cannot run.
  useEffect(() => {
    let mounted = true;
    getTournamentSyncRejections().then((rejections) => {
      if (!mounted) return;
      setTournamentRejections(rejections);
      setTournamentRejectionsLoaded(true);
    }).catch((error) => {
      console.warn('Could not restore tournament sync rejections:', error);
      if (mounted) setLastSyncError(toSyncError(error));
    });
    getClockHeldEvents().then((held) => {
      if (mounted) setClockHeldEvents(held);
    });
    getImportHeldGames().then((held) => {
      if (mounted) setImportHeldGames(held);
    });
    return () => { mounted = false; };
  }, []);

  // Observe count of locally-created events not yet acked by Supabase.
  // A non-zero count means either a sync is pending or sync has failed —
  // in either case the scorer should be able to see it.
  //
  // We query WatermelonDB's internal _status field rather than our
  // app-level synced_at column. synced_at is set to null at create time
  // but nothing updates it after a successful push — only the pulled
  // rows in sync-engine's mapGameEvent get synced_at populated. WDB's
  // synchronize() flow, however, always transitions records from
  // _status='created' to _status='synced' after pushChanges returns
  // successfully, so this query accurately reflects "not yet acked
  // by the server."
  useEffect(() => {
    const collection = database.get<GameEvent>('game_events');
    const subscription = collection
      .query(unsyncedEventsClause())
      .observeCount()
      .subscribe(setPendingEventsCount);
    return () => subscription.unsubscribe();
  }, []);

  // Bootstrap sync on mount — a cold start that is already online never
  // fires the offline→online listener (wasOfflineRef starts false), so a
  // fresh install / new device would otherwise show empty data until the
  // first periodic sync. syncNow itself no-ops when not authenticated.
  useEffect(() => {
    NetInfo.fetch().then((state) => {
      if (state.isConnected && state.isInternetReachable) {
        syncNow();
      }
    });
  }, []);

  // Sync on sign-in — a fresh login on a new device should hydrate
  // immediately (the mount bootstrap already ran unauthenticated and
  // no-oped).
  useEffect(() => {
    const supabase = getSupabaseClient();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (event !== 'SIGNED_IN') return;
      NetInfo.fetch().then((state) => {
        if (state.isConnected && state.isInternetReachable) {
          syncNow();
        }
      });
    });
    return () => subscription.unsubscribe();
  }, []);

  // Leaving the foreground stops the periodic sync. Coming back catches up
  // with one sync at once, and the wait for the next starts when it ends.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        cancelNextSync();
        return;
      }
      void flushClientErrors();
      void syncIfOnline();
    });
    return () => subscription.remove();
  }, []);

  // Sync when network is restored after being offline
  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((state) => {
      const isConnected = state.isConnected && state.isInternetReachable;

      // Reflect connectivity directly, so the scorer sees "offline" the moment
      // signal drops rather than only after a sync attempt has failed.
      setIsOffline(!isConnected);

      // Only the offline -> online transition clears the error, and only
      // because it is about to re-sync. Clearing on every connected callback
      // discarded a genuine failure without starting a new attempt, leaving
      // the scorer with no indicator and no retry.
      if (wasOfflineRef.current && isConnected) {
        setLastSyncError(null);
        syncNow();
      }

      wasOfflineRef.current = !isConnected;
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelNextSync();
    };
  }, []);

  // Start the periodic sync, and start its wait over when events begin to
  // queue, so a play recorded during an idle wait isn't left for 5 minutes.
  const hasPendingEvents = pendingEventsCount > 0;
  useEffect(() => {
    void scheduleNextSync();
  }, [hasPendingEvents]);

  return (
    <SyncContext.Provider
      value={{ isSyncing, lastSyncedAt, lastSyncError, isOffline, pendingEventsCount, tournamentRejections, tournamentRejectionsLoaded, clockHeldEvents, importHeldGames, triggerSync }}
    >
      {children}
    </SyncContext.Provider>
  );
}
