import { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView } from 'react-native';
import { AppModal } from '../../navigation/AppModal';
import {
  likeliestOutKind,
  nearestFielder,
  suggestFieldingSequences,
  type BattedBall,
  type FieldingSuggestionInput,
  type OutKind,
} from '@baseball/shared';
import { FieldDiagram } from './FieldDiagram';
import { HardHitRow, type HardHitControl } from './HardHitRow';
import { PlayEntryPanel, type PlayKind } from './PlayEntryPanel';

/** A batted out entered in the pop-up itself. */
export type FieldPlay = 'out' | 'sac_fly' | 'sac_bunt' | 'double_play' | 'triple_play';

export interface FieldPlayResult {
  battedBall: BattedBall;
  sequence: number[];
  /** The kind of out chosen for an Out; null for every other play. */
  outKind: PlayKind | null;
}

/** The suggested plays for a batted out, shared with PitchInput's sheet with no diagram. */
export function suggestionsForPlay(play: FieldPlay, firstFielder: number | null, kind: PlayKind | null): number[][] {
  let input: FieldingSuggestionInput;
  if (play === 'out') input = { play, outKind: kind === 'other' ? null : kind, firstFielder };
  else if (play === 'triple_play') input = { play };
  else input = { play, firstFielder };
  return suggestFieldingSequences(input);
}

function labelKindForPlay(play: FieldPlay, kind: PlayKind | null): OutKind | null {
  if (play === 'sac_fly') return 'flyout';
  if (play !== 'out' || kind === 'other') return null;
  return kind;
}

/**
 * The pop-up shown after a batted-ball outcome is chosen, when the game
 * tracks hit location. One tap is the common case: it places the ball and
 * selects the nearest fielder. The scorer can pick another fielder, clear it
 * (over the wall), or Skip a play they didn't see — Skip records nothing.
 * On a home run there is no fielder to pick: fielderApplies={false} hides the
 * markers and records location only.
 */
export function FieldLocationModal({
  visible,
  fielderApplies = true,
  play,
  onRecordPlay,
  hardHit,
  onNext,
  onSkip,
}: {
  visible: boolean;
  /** False for a home run: location only, no fielder offered or recorded. */
  fielderApplies?: boolean;
  /**
   * A batted out: once the ball is placed, the play is entered right here —
   * the kind of out (Out only, pre-selected from where it went), suggested
   * plays that record in one tap, and the fielders for anything else.
   * Without it the pop-up takes location and first fielder only (hits, errors).
   */
  play?: FieldPlay;
  onRecordPlay?: (result: FieldPlayResult) => void;
  /** "Hard hit ball?"; never shown for a home run or a sacrifice bunt. */
  hardHit?: HardHitControl | null;
  onNext: (battedBall: BattedBall) => void;
  onSkip: () => void;
}) {
  const [location, setLocation] = useState<{ sprayX: number; sprayY: number } | null>(null);
  const [fielder, setFielder] = useState<number | null>(null);
  const [sequence, setSequence] = useState<number[]>([]);
  const [kind, setKind] = useState<PlayKind | null>(null);
  // Set once the play is handed back, so a second tap can't record it twice.
  const [recorded, setRecorded] = useState(false);

  useEffect(() => {
    if (visible) {
      setLocation(null);
      setFielder(null);
      setSequence([]);
      setKind(null);
      setRecorded(false);
    }
  }, [visible]);

  // A new first fielder starts the play over from him.
  function chooseFielder(next: number | null) {
    setFielder(next);
    setSequence(next === null ? [] : [next]);
  }

  function placeBall(point: { sprayX: number; sprayY: number }) {
    setLocation(point);
    chooseFielder(fielderApplies ? nearestFielder(point.sprayX, point.sprayY) : null);
    if (play === 'out') setKind(likeliestOutKind(point.sprayX, point.sprayY));
  }

  function pressFielder(position: number) {
    chooseFielder(fielder === position ? null : position);
  }

  function recordPlay(entered: number[]) {
    if (!location || !onRecordPlay || recorded) return;
    setRecorded(true);
    onRecordPlay({
      battedBall: { ...location, firstFielder: fielderApplies ? fielder : null },
      sequence: entered,
      outKind: play === 'out' ? kind : null,
    });
  }

  const entersPlay = play !== undefined && location !== null;
  // A home run (no fielder) and a bunt aren't asked about.
  const hardHitAsked = fielderApplies && play !== 'sac_bunt' ? hardHit : null;

  function next() {
    if (!location) return;
    onNext({ ...location, firstFielder: fielderApplies ? fielder : null });
  }

  return (
    <AppModal
      visible={visible}
      transparent
      animationType="fade"
      supportedOrientations={['portrait', 'landscape']}
      onRequestClose={onSkip}
    >
      <View className="flex-1 items-center justify-center bg-black/50 px-4">
        <View className="bg-white rounded-2xl p-4 w-full" style={{ maxWidth: 560, maxHeight: '92%' }}>
          <Text className="text-score-lg font-bold text-gray-900">Where did it go?</Text>
          <Text className="text-score-sm text-gray-500 mb-3">
            {!fielderApplies
              ? 'Tap where the ball left the park.'
              : location
                ? play
                  ? 'Tap a common play, or the fielders in order. Tap a fielder on the field to change who touched it first.'
                  : 'Tap a fielder to change who touched it first.'
                : 'Tap where the ball landed or was fielded.'}
          </Text>
          <ScrollView indicatorStyle="black" style={{ flexGrow: 0, flexShrink: 1 }}>
            <FieldDiagram
              location={location}
              selectedFielder={fielder}
              showFielders={fielderApplies}
              onPlaceBall={placeBall}
              onPressFielder={pressFielder}
            />
            {entersPlay && play && (
              <View className="mt-3">
                <PlayEntryPanel
                  sequence={sequence}
                  onSequenceChange={setSequence}
                  lockFirstFielder
                  outKind={play === 'out' ? { selected: kind, onSelect: setKind } : null}
                  hardHit={hardHitAsked}
                  suggestions={suggestionsForPlay(play, fielder, kind)}
                  labelKind={labelKindForPlay(play, kind)}
                  onRecord={recordPlay}
                />
              </View>
            )}
            {!entersPlay && hardHitAsked && (
              <View className="mt-3">
                <HardHitRow {...hardHitAsked} />
              </View>
            )}
          </ScrollView>
          <View className="flex-row gap-2 mt-3">
            <TouchableOpacity
              className="flex-1 py-3 rounded-xl border border-slate-300 items-center"
              onPress={onSkip}
            >
              <Text className="text-slate-700 font-semibold">Skip</Text>
            </TouchableOpacity>
            {play === undefined && (
              <TouchableOpacity
                className={`flex-1 py-3 rounded-xl items-center ${location ? 'bg-slate-800' : 'bg-slate-300'}`}
                disabled={!location}
                onPress={next}
              >
                <Text className="text-white font-semibold">Next</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </View>
    </AppModal>
  );
}
