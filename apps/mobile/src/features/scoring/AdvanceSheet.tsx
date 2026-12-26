import { useEffect, useRef, useState } from 'react';
import { Alert, View, Text, TouchableOpacity } from 'react-native';
import { AdvanceReason, FIELDING_POSITION_NUMBERS } from '@baseball/shared';
import { AppModal } from '../../navigation/AppModal';
import { fartherBases, type AdvanceChoice, type AdvanceMove } from './advance-options';

type Base = 1 | 2 | 3;

const REASONS: { choice: AdvanceChoice; label: string; sub: string }[] = [
  { choice: 'steal', label: 'Stolen base', sub: 'One base, credited as a steal' },
  { choice: AdvanceReason.WILD_PITCH, label: 'Wild pitch', sub: 'Charged to the pitcher' },
  { choice: AdvanceReason.PASSED_BALL, label: 'Passed ball', sub: 'Charged to the catcher' },
  { choice: AdvanceReason.ON_PLAY, label: 'On the throw', sub: 'Took a base while a play was made elsewhere' },
  { choice: AdvanceReason.ERROR, label: 'On an error', sub: 'A fielder misplayed or threw it away' },
];

const BASE_LABEL: Record<1 | 2 | 3 | 4, string> = { 1: '1st', 2: '2nd', 3: '3rd', 4: 'Home' };

type Step =
  | { kind: 'reason' }
  | { kind: 'error_fielder' }
  | { kind: 'farther'; currentBase: 2 | 3; choice: AdvanceChoice };

/**
 * Why a runner moved up, then how far. A reason records one base at once —
 * the usual case is one tap — and the sheet then offers the bases beyond for
 * a runner who kept going, each recorded as one more advance for the same
 * reason. A steal is always one base: an extra base on the overthrow is a
 * second Advance, On an error.
 */
export function AdvanceSheet({
  runner,
  occupiedBases,
  onRecord,
  onClose,
}: {
  runner: { base: Base; runnerId: string; name: string } | null;
  /** Every occupied base before the move, the runner's own included. */
  occupiedBases: ReadonlyArray<Base>;
  onRecord: (move: AdvanceMove) => Promise<void>;
  onClose: () => void;
}) {
  const [step, setStep] = useState<Step>({ kind: 'reason' });
  const [busy, setBusy] = useState(false);
  // The state above disables the buttons, but only after a re-render: a ref
  // stops a second tap in the same instant from recording a second move.
  const writing = useRef(false);

  useEffect(() => {
    if (runner) setStep({ kind: 'reason' });
  }, [runner]);

  if (!runner) return null;
  const others = occupiedBases.filter((base) => base !== runner.base);
  const nextBase = (runner.base + 1) as 2 | 3 | 4;
  const blockedBy = nextBase < 4 && others.includes(nextBase as Base) ? (nextBase as Base) : null;

  async function record(move: AdvanceMove): Promise<boolean> {
    if (writing.current) return false;
    writing.current = true;
    setBusy(true);
    try {
      await onRecord(move);
      return true;
    } catch (error) {
      console.warn('Advance not recorded', { runnerId: move.runnerId, fromBase: move.fromBase, toBase: move.toBase, error });
      Alert.alert(
        'Advance not recorded',
        'The runner may have been moved without the run. Check the play feed before trying again.',
      );
      return false;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function recordFirstBase(choice: AdvanceChoice, errorBy?: number) {
    if (!runner || blockedBy !== null) return;
    const move: AdvanceMove = { runnerId: runner.runnerId, fromBase: runner.base, toBase: nextBase, choice };
    if (errorBy !== undefined) move.errorBy = errorBy;
    if (!(await record(move))) return;
    if (choice === 'steal' || nextBase === 4) {
      onClose();
      return;
    }
    // One misplay is one error (OBR 9.12): bases taken beyond the first are
    // still "on an error" but carry no second charge.
    setStep({ kind: 'farther', currentBase: nextBase, choice });
  }

  async function recordFarther(toBase: 3 | 4) {
    if (!runner || step.kind !== 'farther') return;
    const move: AdvanceMove = { runnerId: runner.runnerId, fromBase: step.currentBase, toBase, choice: step.choice };
    if (!(await record(move))) return;
    if (toBase === 4) {
      onClose();
      return;
    }
    setStep({ ...step, currentBase: toBase });
  }

  function chooseReason(choice: AdvanceChoice) {
    if (choice === AdvanceReason.ERROR) {
      setStep({ kind: 'error_fielder' });
      return;
    }
    void recordFirstBase(choice);
  }

  return (
    <AppModal visible transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-black/50">
        <View className="bg-white rounded-t-2xl px-5 pb-8 pt-5">
          {step.kind === 'reason' && (
            <>
              <Text className="text-score-lg font-bold text-gray-900 mb-1">
                Advance — {runner.name} on {BASE_LABEL[runner.base]}
              </Text>
              <Text className="text-score-sm text-gray-500 mb-4">
                {blockedBy !== null ? `Move the runner on ${BASE_LABEL[blockedBy]} first.` : 'Why did the runner move up?'}
              </Text>
              <View className="gap-2">
                {REASONS.map(({ choice, label, sub }) => (
                  <TouchableOpacity
                    key={choice}
                    testID={`advance-reason-${choice}`}
                    accessibilityRole="button"
                    disabled={busy || blockedBy !== null}
                    onPress={() => chooseReason(choice)}
                    className={`rounded-xl border px-5 py-3 ${blockedBy !== null ? 'border-slate-200 bg-slate-100' : 'border-slate-300 bg-white'}`}
                  >
                    <Text className="text-slate-800 font-semibold">{label}</Text>
                    <Text className="text-slate-500 text-score-xs mt-0.5">{sub}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TouchableOpacity className="mt-4 py-3 items-center" onPress={onClose}>
                <Text className="text-gray-500 font-semibold">Cancel</Text>
              </TouchableOpacity>
            </>
          )}

          {step.kind === 'error_fielder' && (
            <>
              <Text className="text-score-lg font-bold text-gray-900 mb-1">On an error</Text>
              <Text className="text-score-sm text-gray-500 mb-4">Which fielder made the error?</Text>
              <View className="flex-row flex-wrap gap-2">
                {FIELDING_POSITION_NUMBERS.map((pos) => (
                  <TouchableOpacity
                    key={pos.number}
                    testID={`advance-error-fielder-${pos.number}`}
                    disabled={busy}
                    onPress={() => void recordFirstBase(AdvanceReason.ERROR, pos.number)}
                    className="rounded-xl bg-white border border-gray-300 px-3 py-2 items-center"
                    style={{ width: 64 }}
                  >
                    <Text className="text-score-base font-bold text-gray-900">{pos.number}</Text>
                    <Text className="text-score-11px text-gray-500">{pos.abbr}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              {/* One misplay is one error (OBR 9.12), however many runners it moves. */}
              <TouchableOpacity
                testID="advance-error-already-charged"
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void recordFirstBase(AdvanceReason.ERROR)}
                className="mt-3 rounded-xl border border-slate-300 bg-white px-5 py-3"
              >
                <Text className="text-slate-800 font-semibold">Error already charged</Text>
                <Text className="text-slate-500 text-score-xs mt-0.5">Same error moved the batter or another runner</Text>
              </TouchableOpacity>
              <TouchableOpacity className="mt-4 py-3 items-center" onPress={() => setStep({ kind: 'reason' })}>
                <Text className="text-gray-500 font-semibold">← Back</Text>
              </TouchableOpacity>
            </>
          )}

          {step.kind === 'farther' && (
            <>
              <Text className="text-score-lg font-bold text-gray-900 mb-1">Went farther?</Text>
              <Text className="text-score-sm text-gray-500 mb-4">
                {runner.name} is on {BASE_LABEL[step.currentBase]}.
              </Text>
              <View className="flex-row gap-2">
                {fartherBases(step.currentBase, others).map((base) => (
                  <TouchableOpacity
                    key={base}
                    testID={`advance-farther-${base}`}
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() => void recordFarther(base)}
                    className="flex-1 rounded-xl border border-sky-300 bg-white py-3 items-center"
                  >
                    <Text className="text-score-base font-bold text-sky-900">{BASE_LABEL[base]}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TouchableOpacity
                testID="advance-done"
                className="mt-4 rounded-xl py-4 items-center bg-slate-800"
                onPress={onClose}
              >
                <Text className="text-white font-bold text-score-base">Done</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>
    </AppModal>
  );
}
