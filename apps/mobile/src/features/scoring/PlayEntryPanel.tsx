import { View, Text, TouchableOpacity } from 'react-native';
import {
  FIELDING_POSITION_NUMBERS,
  MAX_FIELDING_SEQUENCE,
  appendThrow,
  fieldingSequenceLabel,
  formatFieldingSequence,
  repeatThrow,
  undoThrow,
  type OutKind,
} from '@baseball/shared';
import { HardHitRow, type HardHitControl } from './HardHitRow';

/** A kind of out the scorer can pick: the four batted-ball kinds, or Other. */
export type PlayKind = OutKind | 'other';

const PLAY_KINDS: { kind: PlayKind; label: string }[] = [
  { kind: 'groundout', label: 'Ground' },
  { kind: 'flyout', label: 'Fly' },
  { kind: 'lineout', label: 'Line' },
  { kind: 'popout', label: 'Pop' },
  { kind: 'other', label: 'Other' },
];

export interface PlayEntryPanelProps {
  sequence: number[];
  onSequenceChange: (next: number[]) => void;
  /** The first fielder came from the field pop-up: Undo never removes him. */
  lockFirstFielder: boolean;
  /** Kind-of-out chips; left out when the play implies the kind. */
  outKind?: { selected: PlayKind | null; onSelect: (kind: PlayKind) => void } | null;
  /** "Hard hit ball?", below the chips; left out for plays it isn't asked about. */
  hardHit?: HardHitControl | null;
  /** False where the fielders are tapped on the field itself. */
  showFielderGrid?: boolean;
  /** False where RecordPlayButton is pinned outside the panel. */
  showRecord?: boolean;
  /** True for a play of two or three outs, where one fielder can make two putouts. */
  canRepeatFielder?: boolean;
  suggestions: number[][];
  /** How one-fielder suggestions are written (F8, 3U). */
  labelKind?: OutKind | null;
  /** `fromSuggestion` is true when a suggested play was tapped, false for Record. */
  onRecord: (sequence: number[], fromSuggestion: boolean) => void;
  recordDisabled?: boolean;
  /** Draw the readout gray: the sequence is a guess the scorer hasn't confirmed. */
  sequenceIsGuess?: boolean;
}

/**
 * Who made the play, laid out the way the caught-stealing sheet first did:
 * the sequence so far, the common plays (one tap records), then every
 * fielder for anything else (unless the field above takes their taps). Holds
 * no state — the field pop-up and PlaySequenceSheet own the sequence and kind.
 */
export function PlayEntryPanel({
  sequence,
  onSequenceChange,
  lockFirstFielder,
  outKind,
  hardHit,
  showFielderGrid = true,
  showRecord = true,
  canRepeatFielder = false,
  suggestions,
  labelKind,
  onRecord,
  recordDisabled = false,
  sequenceIsGuess = false,
}: PlayEntryPanelProps) {
  const repeatable =
    canRepeatFielder && sequence.length < MAX_FIELDING_SEQUENCE
      ? FIELDING_POSITION_NUMBERS.find(({ number }) => number === sequence[sequence.length - 1])
      : undefined;
  const undo = () => onSequenceChange(lockFirstFielder ? undoThrow(sequence) : sequence.slice(0, -1));

  return (
    <View>
      {outKind && (
        <View className="flex-row flex-wrap gap-2 mb-3">
          {PLAY_KINDS.map(({ kind, label }) => {
            const selected = outKind.selected === kind;
            return (
              <TouchableOpacity
                key={kind}
                testID={`out-kind-${kind}`}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => outKind.onSelect(kind)}
                className={`px-3 py-2 rounded-full border ${selected ? 'bg-slate-800 border-slate-800' : 'bg-white border-slate-300'}`}
              >
                <Text className={`text-score-sm font-semibold ${selected ? 'text-white' : 'text-slate-700'}`}>{label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {hardHit && (
        <View className="mb-3">
          <HardHitRow {...hardHit} />
        </View>
      )}

      <View className="flex-row items-center mb-3">
        <Text className="text-score-xs text-gray-500 w-16">Sequence</Text>
        <Text testID="play-sequence-readout" className={`flex-1 text-score-2xl font-bold ${sequenceIsGuess ? 'text-slate-400' : 'text-gray-900'}`}>
          {sequence.length > 0 ? formatFieldingSequence(sequence) : '—'}
        </Text>
        {repeatable && (
          <TouchableOpacity
            testID="play-repeat"
            accessibilityRole="button"
            accessibilityLabel={`${repeatable.label} made the next putout too`}
            onPress={() => onSequenceChange(repeatThrow(sequence))}
            className="px-3 py-1.5 mr-2 rounded-full bg-gray-100 border border-gray-200"
          >
            <Text className="text-score-xs font-semibold text-gray-700">{repeatable.abbr} again</Text>
          </TouchableOpacity>
        )}
        {sequence.length > 0 && (
          <TouchableOpacity
            testID="play-undo"
            onPress={undo}
            className="px-3 py-1.5 rounded-full bg-gray-100 border border-gray-200"
          >
            <Text className="text-score-xs font-semibold text-gray-700">Undo</Text>
          </TouchableOpacity>
        )}
      </View>

      {suggestions.length > 0 && (
        <>
          <Text className="text-score-11px font-semibold text-gray-500 mb-2">SUGGESTED</Text>
          <View className="flex-row flex-wrap gap-2 mb-4">
            {suggestions.map((suggestion) => (
              <TouchableOpacity
                key={suggestion.join('-')}
                testID={`suggestion-${suggestion.join('-')}`}
                accessibilityRole="button"
                accessibilityHint="Records this play"
                onPress={() => onRecord(suggestion, true)}
                className="px-4 py-2.5 rounded-xl bg-white border border-sky-300"
              >
                <Text className="text-score-base font-bold text-sky-900">
                  {fieldingSequenceLabel(suggestion, labelKind)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </>
      )}

      {showFielderGrid && (
        <>
          <Text className="text-score-11px font-semibold text-gray-500 mb-2">OR TAP FIELDERS IN ORDER</Text>
          <View className="flex-row flex-wrap gap-2">
            {FIELDING_POSITION_NUMBERS.map((pos) => (
              <TouchableOpacity
                key={pos.number}
                testID={`fielder-${pos.number}`}
                onPress={() => onSequenceChange(appendThrow(sequence, pos.number))}
                className="rounded-xl bg-white border border-gray-300 px-3 py-2 items-center"
                style={{ width: 64 }}
              >
                <Text className="text-score-base font-bold text-gray-900">{pos.number}</Text>
                <Text className="text-score-11px text-gray-500">{pos.abbr}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </>
      )}

      {showRecord && (
        <View className="mt-4">
          <RecordPlayButton
            sequence={sequence}
            sequenceIsGuess={sequenceIsGuess}
            disabled={recordDisabled}
            onPress={() => onRecord(sequence, false)}
          />
        </View>
      )}
    </View>
  );
}

/** Records the sequence built by hand. The field pop-up pins it in its footer. */
export function RecordPlayButton({
  sequence,
  sequenceIsGuess = false,
  disabled = false,
  onPress,
}: {
  sequence: number[];
  sequenceIsGuess?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      testID="play-record"
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`rounded-xl py-4 items-center ${disabled ? 'bg-slate-300' : 'bg-slate-800'}`}
    >
      <Text className="text-white font-bold text-score-base">
        {/* A guess is recorded as no sequence, so the button doesn't name it. */}
        Record{sequence.length > 0 && !sequenceIsGuess ? ` — ${formatFieldingSequence(sequence)}` : ''}
      </Text>
    </TouchableOpacity>
  );
}
