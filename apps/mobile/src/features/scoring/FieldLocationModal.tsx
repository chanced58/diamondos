import { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView } from 'react-native';
import { AppModal } from '../../navigation/AppModal';
import {
  EMPTY_FIELD_PLAY,
  dropFielder,
  likeliestOutKind,
  placeBall,
  pressFielder,
  suggestFieldingSequences,
  type BattedBall,
  type FieldPlayState,
  type FieldingSuggestionInput,
  type OutKind,
} from '@baseball/shared';
import { FieldDiagram } from './FieldDiagram';
import { HardHitRow, type HardHitControl } from './HardHitRow';
import { PlayEntryPanel, RecordPlayButton, type PlayKind } from './PlayEntryPanel';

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

/** Whether a play has more than one out, so one fielder can make two putouts. */
export function hasSeveralOuts(play: FieldPlay | undefined): boolean {
  return play === 'double_play' || play === 'triple_play';
}

function labelKindForPlay(play: FieldPlay, kind: PlayKind | null): OutKind | null {
  if (play === 'sac_fly') return 'flyout';
  if (play !== 'out' || kind === 'other') return null;
  return kind;
}

/**
 * The pop-up shown after a batted-ball outcome is chosen, when the game
 * tracks hit location. Dragging a fielder to the ball, or tapping where it
 * went (the nearest fielder goes to it), sets the location and first fielder.
 * Tapping a fielder then picks or clears (over the wall) the first one, or on
 * an out adds a throw to him. Skip, for a play they didn't see, records nothing.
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
   * plays that record in one tap, and throws tapped on the field.
   * Without it the pop-up takes location and first fielder only (hits, errors).
   */
  play?: FieldPlay;
  onRecordPlay?: (result: FieldPlayResult) => void;
  /** "Hard hit ball?"; never shown for a home run or a sacrifice bunt. */
  hardHit?: HardHitControl | null;
  onNext: (battedBall: BattedBall) => void;
  onSkip: () => void;
}) {
  const [fieldPlay, setFieldPlay] = useState<FieldPlayState>(EMPTY_FIELD_PLAY);
  const [kind, setKind] = useState<PlayKind | null>(null);
  // Set once the play is handed back, so a second tap can't record it twice.
  const [recorded, setRecorded] = useState(false);
  // The sheet must not scroll under a circle being dragged.
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    // Closing with a circle held must not leave the next play unable to scroll.
    setDragging(false);
    if (visible) {
      setFieldPlay(EMPTY_FIELD_PLAY);
      setKind(null);
      setRecorded(false);
    }
  }, [visible]);

  const { location, firstFielder, sequence } = fieldPlay;

  /** The ball at a new spot, tapped or dragged to: the play starts over. */
  function startPlay(point: { sprayX: number; sprayY: number }, next: FieldPlayState) {
    if (recorded) return;
    setFieldPlay(next);
    if (play === 'out') setKind(likeliestOutKind(point.sprayX, point.sprayY));
  }

  function tapFielder(position: number) {
    if (recorded) return;
    setFieldPlay((current) => pressFielder(current, position, play ? 'throws' : 'first_fielder'));
  }

  function changeKind(next: PlayKind) {
    if (!recorded) setKind(next);
  }

  function changeSequence(next: number[]) {
    if (recorded) return;
    setFieldPlay((current) => ({ ...current, sequence: next }));
  }

  function recordPlay(entered: number[]) {
    if (!location || !onRecordPlay || recorded) return;
    setRecorded(true);
    onRecordPlay({
      battedBall: { ...location, firstFielder },
      sequence: entered,
      outKind: play === 'out' ? kind : null,
    });
  }

  const entersPlay = play !== undefined && location !== null;
  // A home run (no fielder) and a bunt aren't asked about.
  const hardHitAsked = fielderApplies && play !== 'sac_bunt' ? hardHit : null;

  function next() {
    if (!location) return;
    onNext({ ...location, firstFielder });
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
                  ? 'Tap a common play, or the fielders in throwing order.'
                  : 'Tap a fielder to change who touched it first.'
                : 'Drag a fielder to the ball, or tap where it went.'}
          </Text>
          <ScrollView
            testID="field-location-scroll"
            indicatorStyle="black"
            scrollEnabled={!dragging}
            style={{ flexGrow: 0, flexShrink: 1 }}
          >
            <FieldDiagram
              location={location}
              firstFielder={firstFielder}
              playFielders={sequence}
              showFielders={fielderApplies}
              onPlaceBall={(point) => startPlay(point, placeBall(point, fielderApplies))}
              onDropFielder={(position, point) => startPlay(point, dropFielder(position, point))}
              onPressFielder={tapFielder}
              onDragActiveChange={setDragging}
            />
            {entersPlay && play && (
              <View className="mt-3">
                <PlayEntryPanel
                  sequence={sequence}
                  onSequenceChange={changeSequence}
                  lockFirstFielder
                  showFielderGrid={false}
                  showRecord={false}
                  canRepeatFielder={hasSeveralOuts(play)}
                  outKind={play === 'out' ? { selected: kind, onSelect: changeKind } : null}
                  hardHit={hardHitAsked}
                  suggestions={suggestionsForPlay(play, firstFielder, kind)}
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
          <View testID="field-location-footer" className="flex-row gap-2 mt-3">
            <TouchableOpacity
              className="flex-1 py-3 rounded-xl border border-slate-300 items-center justify-center"
              onPress={onSkip}
            >
              <Text className="text-slate-700 font-semibold">Skip</Text>
            </TouchableOpacity>
            {/* Pinned: on a small phone the panel above scrolls. */}
            {entersPlay && (
              <View style={{ flex: 2 }}>
                <RecordPlayButton sequence={sequence} onPress={() => recordPlay(sequence)} />
              </View>
            )}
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
