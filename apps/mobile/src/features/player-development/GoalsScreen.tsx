import { useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { AppModal } from '../../navigation/AppModal';
import { Badge, Button, EmptyState, ErrorState, FormField, SectionHeader, SegmentedControl } from '@baseball/ui';
import {
  GOAL_CATEGORIES,
  GOAL_STAT_METRICS,
  NOTE_MAX_LENGTH,
  formatDate,
  formatGoalMetric,
  type GoalCategory,
  type GoalMetricKey,
  type GoalStatus,
  type PersonalGoal,
  type PlayerDevelopment,
  type PlayerNote,
  type SeasonGoal,
} from '@baseball/shared';
import { describeApiError, isApiError } from '../../lib/api-client';
import { useKeyboardAppearance, useScrollIndicatorStyle, useThemeColors } from '../../theme/ThemeScope';
import { ChoiceChips } from '../practices/ChoiceChips';
import {
  useDevelopment,
  useDevelopmentMutations,
  useNotes,
  usePersonalGoals,
  usePersonalGoalsMutations,
  type NoteSection,
} from './development-api';
import { goalTargetText, isPercentMetric, parseGoalTarget } from './goal-target';

type Segment = 'goals' | 'shared' | 'coach';

const inputClass = 'border border-gray-300 rounded-lg px-3 py-2.5 text-gray-900 bg-white text-base';
const CATEGORY_LABELS = Object.fromEntries(GOAL_CATEGORIES.map((c) => [c.key, c.label])) as Record<GoalCategory, string>;
const METRIC_LABELS = Object.fromEntries(GOAL_STAT_METRICS.map((m) => [m.key, m.label])) as Record<GoalMetricKey, string>;
const STATUS_LABELS: Record<GoalStatus, string> = { active: 'Active', achieved: 'Achieved', dropped: 'Dropped' };
const STATUS_OPTIONS = ['active', 'achieved', 'dropped'] as const;

/** Chip rows are multi-select; a single choice is the newly tapped one, or none when the chosen one is tapped again. */
function pickOne<T extends string>(current: T | null, picked: T[]): T | null {
  return picked.find((value) => value !== current) ?? null;
}

const fail = (title: string) => (error: unknown) => Alert.alert(title, describeApiError(error));

/** What a goal sheet or note editor is open on. */
type Editing =
  | { kind: 'season'; goal: SeasonGoal | null }
  | { kind: 'personal'; goal: PersonalGoal | null }
  | { kind: 'note'; note: PlayerNote };

/**
 * A roster player's goals and notes for one team: season goals with stat
 * progress, the player's personal goals, the shared Player section and (for
 * coaches) coach-only notes. Online-only; every rule (who edits, who sees the
 * coach section) comes from the server's `can` and per-item flags.
 */
export function GoalsScreen({ teamId, playerId }: { teamId: string | null; playerId: string }) {
  const [seasonId, setSeasonId] = useState<string | undefined>(undefined);
  const [segment, setSegment] = useState<Segment>('goals');
  const [editing, setEditing] = useState<Editing | null>(null);
  const query = useDevelopment(teamId, playerId, seasonId);
  const indicator = useScrollIndicatorStyle();

  if (!teamId) return <EmptyState title="No team" message="Join a team to see goals and notes." />;
  if (query.isPending) {
    return (
      <View className="flex-1 items-center justify-center bg-gray-50">
        <ActivityIndicator />
      </View>
    );
  }
  if (!query.data) {
    // Past the access check the only refusal is the plan: the team's plan lacks goals and notes.
    if (isApiError(query.error) && query.error.kind === 'forbidden') {
      return <EmptyState title="Not on your plan" message={describeApiError(query.error)} />;
    }
    return <ErrorState message={describeApiError(query.error)} onRetry={() => void query.refetch()} />;
  }

  const data = query.data;
  const segments = [
    { value: 'goals' as const, label: 'Goals' },
    { value: 'shared' as const, label: 'Player section' },
    ...(data.coachNotes ? [{ value: 'coach' as const, label: 'Coach notes' }] : []),
  ];
  const activeSegment = segments.some((s) => s.value === segment) ? segment : 'goals';

  return (
    <View className="flex-1 bg-gray-50">
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }} keyboardShouldPersistTaps="handled" indicatorStyle={indicator}>
        <SegmentedControl options={segments} value={activeSegment} onChange={setSegment} />
        {activeSegment === 'goals' ? (
          <GoalsTab teamId={teamId} playerId={playerId} data={data} onSeason={setSeasonId} onEdit={setEditing} />
        ) : (
          // Keyed by section: each thread gets its own composer, so a coach-only draft never carries into the shared one.
          <NotesTab
            key={activeSegment}
            teamId={teamId}
            playerId={playerId}
            data={data}
            section={activeSegment}
            onEdit={(note) => setEditing({ kind: 'note', note })}
          />
        )}
      </ScrollView>
      {editing && <EditorSheet teamId={teamId} playerId={playerId} data={data} editing={editing} onClose={() => setEditing(null)} />}
    </View>
  );
}

/**
 * A login's personal goals on their own, for a player or parent whose shared team's plan lacks goals and notes
 * while another of the login's teams has them (`personalGoalsOnly` from `/me/development-players`). There are
 * no season goals, Player section or coach notes here: the shared team's plan would refuse them. The player
 * also chooses which of their teams' coaches see the goals.
 */
export function PersonalGoalsScreen({ userId, firstName }: { userId: string; firstName?: string }) {
  const [editing, setEditing] = useState<{ goal: PersonalGoal | null } | null>(null);
  const query = usePersonalGoals(userId);
  const mutations = usePersonalGoalsMutations(userId);
  const indicator = useScrollIndicatorStyle();

  if (query.isPending) {
    return (
      <View className="flex-1 items-center justify-center bg-gray-50">
        <ActivityIndicator />
      </View>
    );
  }
  if (!query.data) {
    // Past the access check the only refusal is the plan: none of the login's teams has goals and notes any more.
    if (isApiError(query.error) && query.error.kind === 'forbidden') {
      return <EmptyState title="Not on your plan" message={describeApiError(query.error)} />;
    }
    return <ErrorState message={describeApiError(query.error)} onRetry={() => void query.refetch()} />;
  }

  const { goals, teams, canHide } = query.data;
  const owner = firstName?.trim() ? `${firstName.trim()}’s` : 'your player’s';
  const confirmDelete = (goal: PersonalGoal) =>
    Alert.alert(`Delete “${goal.title}”?`, 'This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => mutations.deletePersonalGoal.mutate(goal.id, { onError: fail('Couldn’t delete the goal') }),
      },
    ]);
  const close = () => setEditing(null);

  return (
    <View className="flex-1 bg-gray-50">
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }} keyboardShouldPersistTaps="handled" indicatorStyle={indicator}>
        <SectionHeader title="Personal goals" />
        <Text className="text-xs text-gray-500 mb-3">
          {canHide ? 'Your goals, apart from any one team’s season.' : `Goals that are ${owner}, apart from any one team’s season.`}
        </Text>
        {goals.length === 0 && <Text className="text-sm text-gray-500 mb-3">No personal goals yet.</Text>}
        {goals.map((goal) => (
          <PersonalGoalCard
            key={goal.id}
            goal={goal}
            onActions={() => itemActions(goal.title, goal.canEdit, goal.canEdit, () => setEditing({ goal }), () => confirmDelete(goal))}
          />
        ))}
        <Button label="Add a personal goal" variant="secondary" onPress={() => setEditing({ goal: null })} />

        {canHide && teams.length > 0 && (
          <>
            <SectionHeader title="Teams that see them" />
            {teams.map((team) => (
              <View key={team.teamId} className="bg-white rounded-xl border border-gray-200 p-4 mb-3 flex-row items-center justify-between gap-2">
                <View className="flex-1">
                  <Text className="text-base text-gray-900">{team.teamName}</Text>
                  <Text className="text-xs text-gray-500 mt-0.5">{team.hidden ? 'Hidden from coaches' : 'Coaches can see them'}</Text>
                </View>
                <Button
                  label={team.hidden ? 'Show' : 'Hide'}
                  size="sm"
                  variant="ghost"
                  accessibilityLabel={`${team.hidden ? 'Show personal goals to' : 'Hide personal goals from'} ${team.teamName}`}
                  onPress={() =>
                    mutations.setPersonalGoalsHidden.mutate(
                      { teamId: team.teamId, hidden: !team.hidden },
                      { onError: fail('Couldn’t change who sees them') },
                    )
                  }
                />
              </View>
            ))}
          </>
        )}
      </ScrollView>
      {editing && (
        <AppModal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1 bg-gray-50">
            <GoalForm
              title={editing.goal ? 'Edit personal goal' : 'New personal goal'}
              season={false}
              goal={editing.goal}
              saving={mutations.createPersonalGoal.isPending || mutations.updatePersonalGoal.isPending}
              onCancel={close}
              onSave={(values) => savePersonalGoal(mutations, editing.goal, values, close)}
            />
          </KeyboardAvoidingView>
        </AppModal>
      )}
    </View>
  );
}

// ------------------------------------------------------------------ goals

function GoalsTab({
  teamId,
  playerId,
  data,
  onSeason,
  onEdit,
}: {
  teamId: string;
  playerId: string;
  data: PlayerDevelopment;
  onSeason: (seasonId: string) => void;
  onEdit: (editing: Editing) => void;
}) {
  const mutations = useDevelopmentMutations(teamId, playerId, data.player.userId);
  const hasSeason = data.seasons.length > 0 && data.seasonId !== null;
  const confirmDelete = (title: string, run: () => void) =>
    Alert.alert(`Delete “${title}”?`, 'This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: run },
    ]);

  const personal = data.personalGoals;
  // Hidden from this team: nothing shows, except to the player, who still sees and can show them.
  const showPersonal = !(personal.state === 'hidden' && !personal.canHide);
  return (
    <View>
      <SectionHeader title="Season goals" />
      {hasSeason ? (
        <>
          {data.seasons.length > 1 && (
            <View className="mb-3">
              <ChoiceChips
                options={data.seasons.map((s) => s.id)}
                labels={Object.fromEntries(data.seasons.map((s) => [s.id, s.name]))}
                selected={data.seasonId ? [data.seasonId] : []}
                onChange={(picked) => {
                  const next = picked.find((id) => id !== data.seasonId);
                  if (next) onSeason(next);
                }}
              />
            </View>
          )}
          {data.seasonGoals.length === 0 && <Text className="text-sm text-gray-500 mb-3">No season goals yet.</Text>}
          {data.seasonGoals.map((goal, index) => (
            <SeasonGoalCard
              key={goal.id}
              goal={goal}
              canMoveUp={goal.canEdit && index > 0}
              canMoveDown={goal.canEdit && index < data.seasonGoals.length - 1}
              onMove={(direction) => mutations.moveSeasonGoal.mutate({ goalId: goal.id, direction }, { onError: fail('Couldn’t move the goal') })}
              onActions={() =>
                itemActions(goal.title, goal.canEdit, goal.canDelete, () => onEdit({ kind: 'season', goal }), () =>
                  confirmDelete(goal.title, () => mutations.deleteSeasonGoal.mutate(goal.id, { onError: fail('Couldn’t delete the goal') })),
                )
              }
            />
          ))}
          {data.can.addSeasonGoal && <Button label="Add a season goal" variant="secondary" onPress={() => onEdit({ kind: 'season', goal: null })} />}
        </>
      ) : (
        <View className="bg-white rounded-xl border border-gray-200 p-4">
          <Text className="text-sm text-gray-900">Season goals need a season.</Text>
          {data.can.isCoach && <Text className="text-sm text-gray-500 mt-1">Set one up on the Seasons screen in More.</Text>}
        </View>
      )}

      {showPersonal && (
        <>
          <SectionHeader title="Personal goals" />
          {personal.state === 'no_login' ? (
            <Text className="text-sm text-gray-500">Personal goals appear once {data.player.firstName} accepts their invitation.</Text>
          ) : (
            <>
              {personal.goals.length === 0 && <Text className="text-sm text-gray-500 mb-3">No personal goals yet.</Text>}
              {personal.goals.map((goal) => (
                <PersonalGoalCard
                  key={goal.id}
                  goal={goal}
                  onActions={() =>
                    itemActions(goal.title, goal.canEdit, goal.canEdit, () => onEdit({ kind: 'personal', goal }), () =>
                      confirmDelete(goal.title, () => mutations.deletePersonalGoal.mutate(goal.id, { onError: fail('Couldn’t delete the goal') })),
                    )
                  }
                />
              ))}
              {personal.canAdd && <Button label="Add a personal goal" variant="secondary" onPress={() => onEdit({ kind: 'personal', goal: null })} />}
            </>
          )}
          {personal.canHide && personal.state !== 'no_login' && (
            <View className="mt-3">
              <Button
                label={personal.hidden ? 'Show personal goals to coaches' : 'Hide personal goals from coaches'}
                variant="ghost"
                loading={mutations.setPersonalGoalsHidden.isPending}
                onPress={() => mutations.setPersonalGoalsHidden.mutate(!personal.hidden, { onError: fail('Couldn’t change who sees them') })}
              />
            </View>
          )}
        </>
      )}
    </View>
  );
}

/** Long-press menu: Edit and Delete, each only when the server allows it. */
function itemActions(title: string, canEdit: boolean, canDelete: boolean, edit: () => void, remove: () => void) {
  if (!canEdit && !canDelete) return;
  Alert.alert(title, undefined, [
    ...(canEdit ? [{ text: 'Edit', onPress: edit }] : []),
    ...(canDelete ? [{ text: 'Delete', style: 'destructive' as const, onPress: remove }] : []),
    { text: 'Cancel', style: 'cancel' as const },
  ]);
}

function SeasonGoalCard({
  goal,
  canMoveUp,
  canMoveDown,
  onMove,
  onActions,
}: {
  goal: SeasonGoal;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (direction: 'up' | 'down') => void;
  onActions: () => void;
}) {
  const metric = goal.metric ? GOAL_STAT_METRICS.find((m) => m.key === goal.metric) : undefined;
  const progress =
    metric && goal.progress
      ? `${METRIC_LABELS[metric.key]}: ${goal.progress.current === null ? 'no sample yet' : formatGoalMetric(metric, goal.progress.current)} of ${formatGoalMetric(metric, goal.progress.target)}`
      : null;
  return (
    <TouchableOpacity onLongPress={onActions} activeOpacity={0.8} className="bg-white rounded-xl border border-gray-200 p-4 mb-3">
      <View className="flex-row items-start justify-between gap-2">
        <Text className="flex-1 text-base font-semibold text-gray-900">{goal.title}</Text>
        <Badge label={STATUS_LABELS[goal.status]} />
      </View>
      <Text className="text-xs text-gray-500 mt-1">
        {CATEGORY_LABELS[goal.category]}
        {goal.createdByName ? ` · set by ${goal.createdByName}` : ''}
      </Text>
      {goal.details && <Text className="text-sm text-gray-700 mt-2">{goal.details}</Text>}
      {progress && (
        <Text className={`text-sm mt-2 ${goal.progress?.met ? 'text-green-700 font-semibold' : 'text-gray-700'}`}>{progress}</Text>
      )}
      {(canMoveUp || canMoveDown) && (
        <View className="flex-row gap-2 mt-2">
          {canMoveUp && <Button label="Move up" size="sm" variant="ghost" onPress={() => onMove('up')} />}
          {canMoveDown && <Button label="Move down" size="sm" variant="ghost" onPress={() => onMove('down')} />}
        </View>
      )}
    </TouchableOpacity>
  );
}

function PersonalGoalCard({ goal, onActions }: { goal: PersonalGoal; onActions: () => void }) {
  return (
    <TouchableOpacity onLongPress={onActions} activeOpacity={0.8} className="bg-white rounded-xl border border-gray-200 p-4 mb-3">
      <View className="flex-row items-start justify-between gap-2">
        <Text className="flex-1 text-base font-semibold text-gray-900">{goal.title}</Text>
        <Badge label={STATUS_LABELS[goal.status]} />
      </View>
      {goal.targetDate && <Text className="text-xs text-gray-500 mt-1">Target {goal.targetDate}</Text>}
      {goal.details && <Text className="text-sm text-gray-700 mt-2">{goal.details}</Text>}
    </TouchableOpacity>
  );
}

// ------------------------------------------------------------------ notes

function NotesTab({
  teamId,
  playerId,
  data,
  section,
  onEdit,
}: {
  teamId: string;
  playerId: string;
  data: PlayerDevelopment;
  section: NoteSection;
  onEdit: (note: PlayerNote) => void;
}) {
  const mutations = useDevelopmentMutations(teamId, playerId, data.player.userId);
  const firstPage = section === 'coach' ? data.coachNotes : data.sharedNotes;
  const firstCursor = firstPage?.nextCursor ?? null;
  // The cursor the user asked older notes for; a new first-page cursor (after a refresh) starts over.
  const [requestedFor, setRequestedFor] = useState<string | null>(null);
  const requested = firstCursor !== null && requestedFor === firstCursor;
  const more = useNotes(teamId, playerId, section, firstCursor, requested);
  const notes = [...(firstPage?.notes ?? []), ...(more.data?.pages.flatMap((page) => page.notes) ?? [])];
  const canAdd = section === 'coach' ? data.can.isCoach : data.can.addSharedNote;
  const hasMore = requested && more.data ? more.hasNextPage : firstCursor !== null;

  const confirmDelete = (note: PlayerNote) =>
    Alert.alert('Delete this note?', 'This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => mutations.deleteNote.mutate(note.id, { onError: fail('Couldn’t delete the note') }) },
    ]);

  return (
    <View>
      <SectionHeader title={section === 'coach' ? 'Coach notes' : 'Player section'} />
      <Text className="text-xs text-gray-500 mb-3">
        {section === 'coach' ? 'Only coaches can see these.' : 'Everyone with access to this player can see these.'}
      </Text>
      {canAdd && <NoteComposer teamId={teamId} playerId={playerId} data={data} section={section} />}
      {notes.length === 0 && <Text className="text-sm text-gray-500">No notes yet.</Text>}
      {notes.map((note) => (
        <TouchableOpacity
          key={note.id}
          activeOpacity={0.8}
          onLongPress={() => itemActions('Note', note.canEdit, note.canDelete, () => onEdit(note), () => confirmDelete(note))}
          className="bg-white rounded-xl border border-gray-200 p-4 mt-3"
        >
          <Text className="text-xs text-gray-500 mb-1">
            {note.authorName ?? 'Someone'} · {formatDate(note.createdAt)}
          </Text>
          <Text className="text-sm text-gray-900">{note.body}</Text>
        </TouchableOpacity>
      ))}
      {hasMore && (
        <View className="mt-3">
          <Button
            label="Load older notes"
            variant="secondary"
            loading={more.isFetching}
            onPress={() => (requested ? void more.fetchNextPage() : setRequestedFor(firstCursor))}
          />
        </View>
      )}
    </View>
  );
}

function NoteComposer({ teamId, playerId, data, section }: { teamId: string; playerId: string; data: PlayerDevelopment; section: NoteSection }) {
  const [body, setBody] = useState('');
  const [goalKey, setGoalKey] = useState<string | null>(null);
  const mutations = useDevelopmentMutations(teamId, playerId, data.player.userId);
  const colors = useThemeColors();
  const keyboardAppearance = useKeyboardAppearance();

  const goals = [
    ...data.seasonGoals.map((g) => ({ key: `season:${g.id}`, title: g.title })),
    ...(section === 'shared' && data.personalGoals.state === 'shown'
      ? data.personalGoals.goals.map((g) => ({ key: `personal:${g.id}`, title: g.title }))
      : []),
  ];
  const submit = () => {
    const [kind, id] = goalKey ? goalKey.split(':') : [null, null];
    mutations.createNote.mutate(
      { section, body, seasonGoalId: kind === 'season' ? id : null, personalGoalId: kind === 'personal' ? id : null },
      {
        onSuccess: () => {
          setBody('');
          setGoalKey(null);
        },
        onError: fail('Couldn’t add the note'),
      },
    );
  };

  return (
    <View className="bg-white rounded-xl border border-gray-200 p-4">
      <TextInput
        accessibilityLabel="New note"
        className={`${inputClass} min-h-[88px]`}
        multiline
        textAlignVertical="top"
        placeholder="Write a note…"
        placeholderTextColor={colors['fg-subtle']}
        keyboardAppearance={keyboardAppearance}
        maxLength={NOTE_MAX_LENGTH}
        value={body}
        onChangeText={setBody}
      />
      {goals.length > 0 && (
        <View className="mt-3">
          <Text className="text-xs font-medium text-gray-600 mb-1">About a goal (optional)</Text>
          <ChoiceChips
            options={goals.map((g) => g.key)}
            labels={Object.fromEntries(goals.map((g) => [g.key, g.title]))}
            selected={goalKey ? [goalKey] : []}
            onChange={(picked) => setGoalKey(pickOne(goalKey, picked))}
          />
        </View>
      )}
      <View className="mt-3">
        <Button label="Add note" loading={mutations.createNote.isPending} disabled={body.trim() === ''} onPress={submit} />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- editors

function EditorSheet({
  teamId,
  playerId,
  data,
  editing,
  onClose,
}: {
  teamId: string;
  playerId: string;
  data: PlayerDevelopment;
  editing: Editing;
  onClose: () => void;
}) {
  const mutations = useDevelopmentMutations(teamId, playerId, data.player.userId);
  const done = { onSuccess: onClose };
  return (
    <AppModal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1 bg-gray-50">
        {editing.kind === 'season' && (
          <GoalForm
            title={editing.goal ? 'Edit season goal' : 'New season goal'}
            season
            goal={editing.goal}
            saving={mutations.createSeasonGoal.isPending || mutations.updateSeasonGoal.isPending}
            onCancel={onClose}
            onSave={(values) => {
              const onError = fail('Couldn’t save the goal');
              if (editing.goal) {
                mutations.updateSeasonGoal.mutate(
                  {
                    goalId: editing.goal.id,
                    changes: {
                      expectedUpdatedAt: editing.goal.updatedAt,
                      title: values.title,
                      details: values.details,
                      category: values.category,
                      metric: values.metric,
                      targetValue: values.targetValue,
                      status: values.status,
                    },
                  },
                  { ...done, onError },
                );
              } else if (data.seasonId) {
                mutations.createSeasonGoal.mutate(
                  {
                    seasonId: data.seasonId,
                    title: values.title,
                    details: values.details,
                    category: values.category,
                    metric: values.metric,
                    targetValue: values.targetValue,
                  },
                  { ...done, onError },
                );
              }
            }}
          />
        )}
        {editing.kind === 'personal' && (
          <GoalForm
            title={editing.goal ? 'Edit personal goal' : 'New personal goal'}
            season={false}
            goal={editing.goal}
            saving={mutations.createPersonalGoal.isPending || mutations.updatePersonalGoal.isPending}
            onCancel={onClose}
            onSave={(values) => savePersonalGoal(mutations, editing.goal, values, onClose)}
          />
        )}
        {editing.kind === 'note' && (
          <NoteEditor
            note={editing.note}
            saving={mutations.updateNote.isPending}
            onCancel={onClose}
            onSave={(body) =>
              mutations.updateNote.mutate(
                { noteId: editing.note.id, changes: { expectedUpdatedAt: editing.note.updatedAt, body } },
                { ...done, onError: fail('Couldn’t save the note') },
              )
            }
          />
        )}
      </KeyboardAvoidingView>
    </AppModal>
  );
}

type PersonalGoalWrites = Pick<ReturnType<typeof usePersonalGoalsMutations>, 'createPersonalGoal' | 'updatePersonalGoal'>;

/** Adds a personal goal, or saves an edit of `goal` with the `updatedAt` it was opened with; `onSaved` closes the sheet. */
function savePersonalGoal(writes: PersonalGoalWrites, goal: PersonalGoal | null, values: GoalFormValues, onSaved: () => void) {
  const options = { onSuccess: onSaved, onError: fail('Couldn’t save the goal') };
  if (!goal) {
    writes.createPersonalGoal.mutate({ title: values.title, details: values.details, targetDate: values.targetDate }, options);
    return;
  }
  writes.updatePersonalGoal.mutate(
    {
      goalId: goal.id,
      changes: {
        expectedUpdatedAt: goal.updatedAt,
        title: values.title,
        details: values.details,
        targetDate: values.targetDate,
        status: values.status,
      },
    },
    options,
  );
}

interface GoalFormValues {
  title: string;
  details: string | null;
  category: GoalCategory;
  metric: GoalMetricKey | null;
  targetValue: number | null;
  targetDate: string | null;
  status: GoalStatus;
}

function GoalForm({
  title: heading,
  season,
  goal,
  saving,
  onCancel,
  onSave,
}: {
  title: string;
  season: boolean;
  goal: SeasonGoal | PersonalGoal | null;
  saving: boolean;
  onCancel: () => void;
  onSave: (values: GoalFormValues) => void;
}) {
  const colors = useThemeColors();
  const keyboardAppearance = useKeyboardAppearance();
  const seasonGoal = goal && 'category' in goal ? goal : null;
  const personalGoal = goal && 'targetDate' in goal ? goal : null;
  const [title, setTitle] = useState(goal?.title ?? '');
  const [details, setDetails] = useState(goal?.details ?? '');
  const [category, setCategory] = useState<GoalCategory>(seasonGoal?.category ?? 'hitting');
  const [metric, setMetric] = useState<GoalMetricKey | null>(seasonGoal?.metric ?? null);
  const [target, setTarget] = useState(goalTargetText(seasonGoal?.metric ?? null, seasonGoal?.targetValue ?? null));
  const [targetDate, setTargetDate] = useState(personalGoal?.targetDate ?? '');
  const [status, setStatus] = useState<GoalStatus>(goal?.status ?? 'active');
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    if (title.trim() === '') return setError('Give the goal a title.');
    const targetValue = parseGoalTarget(metric, target);
    if (season && (metric === null) !== (targetValue === null)) return setError('A stat goal needs both a stat and a target.');
    if (targetValue !== null && !Number.isFinite(targetValue)) return setError('The target must be a number.');
    if (!season && targetDate.trim() !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(targetDate.trim())) return setError('Use the date format YYYY-MM-DD.');
    setError(null);
    onSave({
      title: title.trim(),
      details: details.trim() === '' ? null : details,
      category,
      metric,
      targetValue,
      targetDate: targetDate.trim() === '' ? null : targetDate.trim(),
      status,
    });
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
      <Text className="text-xl font-bold text-gray-900 mb-4">{heading}</Text>
      <FormField label="Title" required>
        <TextInput
          accessibilityLabel="Goal title"
          className={inputClass}
          value={title}
          onChangeText={setTitle}
          maxLength={120}
          placeholderTextColor={colors['fg-subtle']}
          keyboardAppearance={keyboardAppearance}
        />
      </FormField>
      <FormField label="Details">
        <TextInput
          accessibilityLabel="Goal details"
          className={`${inputClass} min-h-[72px]`}
          multiline
          textAlignVertical="top"
          value={details}
          onChangeText={setDetails}
          maxLength={1000}
          placeholderTextColor={colors['fg-subtle']}
          keyboardAppearance={keyboardAppearance}
        />
      </FormField>
      {season ? (
        <>
          <FormField label="Category">
            <ChoiceChips
              options={GOAL_CATEGORIES.map((c) => c.key)}
              labels={CATEGORY_LABELS}
              selected={[category]}
              onChange={(picked) => setCategory(pickOne(category, picked) ?? category)}
            />
          </FormField>
          <FormField label="Stat to track (optional)" hint="Progress comes from the season’s game stats.">
            <ChoiceChips
              options={GOAL_STAT_METRICS.map((m) => m.key)}
              labels={METRIC_LABELS}
              selected={metric ? [metric] : []}
              onChange={(picked) => setMetric(pickOne(metric, picked))}
            />
          </FormField>
          {metric && (
            <FormField label={isPercentMetric(metric) ? 'Target (%)' : 'Target'} required>
              <TextInput
                accessibilityLabel="Target value"
                className={inputClass}
                keyboardType="decimal-pad"
                value={target}
                onChangeText={setTarget}
                placeholderTextColor={colors['fg-subtle']}
                keyboardAppearance={keyboardAppearance}
              />
            </FormField>
          )}
        </>
      ) : (
        <FormField label="Target date" hint="YYYY-MM-DD, optional">
          <TextInput
            accessibilityLabel="Target date"
            className={inputClass}
            value={targetDate}
            onChangeText={setTargetDate}
            maxLength={10}
            placeholder="2027-05-01"
            placeholderTextColor={colors['fg-subtle']}
            keyboardAppearance={keyboardAppearance}
          />
        </FormField>
      )}
      {goal && (
        <FormField label="Status">
          <ChoiceChips
            options={STATUS_OPTIONS}
            labels={STATUS_LABELS}
            selected={[status]}
            onChange={(picked) => setStatus(pickOne(status, picked) ?? status)}
          />
        </FormField>
      )}
      {error && <Text className="text-sm text-red-700 mb-3">{error}</Text>}
      <View className="flex-row gap-3 mt-2">
        <View className="flex-1">
          <Button label="Cancel" variant="secondary" onPress={onCancel} />
        </View>
        <View className="flex-1">
          <Button label="Save" loading={saving} onPress={submit} />
        </View>
      </View>
    </ScrollView>
  );
}

function NoteEditor({ note, saving, onCancel, onSave }: { note: PlayerNote; saving: boolean; onCancel: () => void; onSave: (body: string) => void }) {
  const colors = useThemeColors();
  const keyboardAppearance = useKeyboardAppearance();
  const [body, setBody] = useState(note.body);
  return (
    <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
      <Text className="text-xl font-bold text-gray-900 mb-4">Edit note</Text>
      <TextInput
        accessibilityLabel="Note"
        className={`${inputClass} min-h-[140px]`}
        multiline
        textAlignVertical="top"
        value={body}
        onChangeText={setBody}
        maxLength={NOTE_MAX_LENGTH}
        placeholderTextColor={colors['fg-subtle']}
        keyboardAppearance={keyboardAppearance}
      />
      <View className="flex-row gap-3 mt-4">
        <View className="flex-1">
          <Button label="Cancel" variant="secondary" onPress={onCancel} />
        </View>
        <View className="flex-1">
          <Button label="Save" loading={saving} disabled={body.trim() === ''} onPress={() => onSave(body)} />
        </View>
      </View>
    </ScrollView>
  );
}
