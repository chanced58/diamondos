import { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView } from 'react-native';
import type { OutKind } from '@baseball/shared';
import { AppModal } from '../../navigation/AppModal';
import { PlayEntryPanel, type PlayKind } from './PlayEntryPanel';
import type { HardHitControl } from './HardHitRow';

export interface PlaySequenceSheetProps {
  visible: boolean;
  title: string;
  subtitle?: string;
  initialSequence: number[];
  /**
   * The seed is only a guess (a runner thrown out on a hit, seeded with who
   * fielded the ball): until the scorer taps a suggestion, a fielder or Undo,
   * Record hands back no sequence, so a guess never credits a putout.
   */
  seedIsGuess?: boolean;
  /** Ask the kind of out (a batted out with no field pop-up). Record waits for it. */
  outKindRequired?: boolean;
  /** "Hard hit ball?", for a batted ball; left out for a runner putout. */
  hardHit?: HardHitControl | null;
  /** True for a play of two or three outs, where one fielder can make two putouts. */
  canRepeatFielder?: boolean;
  suggestionsFor: (firstFielder: number | null, kind: PlayKind | null) => number[][];
  onRecord: (result: { sequence: number[]; outKind: PlayKind | null }) => void;
  onCancel: () => void;
}

/** The play-entry layout as a sheet of its own, for outs with no field tap. */
export function PlaySequenceSheet({
  visible,
  title,
  subtitle = 'Tap a common play, or the fielders in order.',
  initialSequence,
  seedIsGuess = false,
  outKindRequired = false,
  hardHit,
  canRepeatFielder = false,
  suggestionsFor,
  onRecord,
  onCancel,
}: PlaySequenceSheetProps) {
  const [sequence, setSequence] = useState<number[]>(initialSequence);
  const [kind, setKind] = useState<PlayKind | null>(null);
  const [edited, setEdited] = useState(false);
  // Set once the play is handed back: a second tap before the sheet closes
  // must not record the out twice.
  const [recorded, setRecorded] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setSequence(initialSequence);
    setKind(null);
    setEdited(false);
    setRecorded(false);
    // initialSequence is read only when the sheet opens.
  }, [visible]);

  const unconfirmedGuess = seedIsGuess && !edited;
  const waitingForKind = outKindRequired && kind === null;
  const suggestions = waitingForKind ? [] : suggestionsFor(sequence[0] ?? null, kind);
  const labelKind: OutKind | null = kind && kind !== 'other' ? kind : null;

  function record(entered: number[], fromSuggestion: boolean) {
    if (waitingForKind || recorded) return;
    setRecorded(true);
    // Tapping a suggestion confirms the guess; Record on an untouched guess records none.
    onRecord({ sequence: unconfirmedGuess && !fromSuggestion ? [] : entered, outKind: kind });
  }

  return (
    <AppModal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <View className="flex-1 justify-end bg-black/50">
        <View className="bg-white rounded-t-2xl px-5 pb-8 pt-5" style={{ maxHeight: '90%' }}>
          <Text className="text-score-lg font-bold text-gray-900 mb-1">{title}</Text>
          <Text className="text-score-sm text-gray-500 mb-4">
            {unconfirmedGuess ? `${subtitle} The number shown is a guess until you tap.` : subtitle}
          </Text>
          <ScrollView indicatorStyle="black">
            <PlayEntryPanel
              sequence={sequence}
              onSequenceChange={(next) => {
                if (recorded) return;
                setEdited(true);
                setSequence(next);
              }}
              lockFirstFielder={false}
              outKind={outKindRequired ? { selected: kind, onSelect: setKind } : null}
              hardHit={hardHit}
              canRepeatFielder={canRepeatFielder}
              suggestions={suggestions}
              labelKind={labelKind}
              onRecord={record}
              sequenceIsGuess={unconfirmedGuess && sequence.length > 0}
              recordDisabled={waitingForKind}
            />
          </ScrollView>
          <TouchableOpacity className="mt-2 py-3 items-center" onPress={onCancel}>
            <Text className="text-gray-500 font-semibold">Cancel</Text>
          </TouchableOpacity>
        </View>
      </View>
    </AppModal>
  );
}
