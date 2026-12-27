import { Text, TouchableOpacity, View } from 'react-native';
import { TEAM_ROLE_LABELS, type ChannelPerson } from '@baseball/shared';
import { ListGroup } from '../navigation/ListGroup';

export function personName(person: Pick<ChannelPerson, 'firstName' | 'lastName'>): string {
  return `${person.firstName} ${person.lastName}`.trim() || 'No name yet';
}

export function personRole(role: string | null): string {
  if (!role) return '';
  return (TEAM_ROLE_LABELS as Record<string, string>)[role] ?? role;
}

interface PeoplePickerProps {
  people: ChannelPerson[];
  selected: string[];
  onChange: (userIds: string[]) => void;
}

/** Tick people from the team, for a new channel or one that has room for more. */
export function PeoplePicker({ people, selected, onChange }: PeoplePickerProps) {
  if (people.length === 0) return <Text className="text-sm text-gray-500">No one else on the team to add yet.</Text>;
  return (
    <ListGroup>
      {people.map((person) => {
        const checked = selected.includes(person.userId);
        return (
          <TouchableOpacity
            key={person.userId}
            accessibilityRole="checkbox"
            accessibilityState={{ checked }}
            accessibilityLabel={`${personName(person)}, ${personRole(person.role)}`}
            onPress={() => onChange(checked ? selected.filter((id) => id !== person.userId) : [...selected, person.userId])}
            className="flex-row items-center bg-white px-4 py-3.5 min-h-[52px]"
          >
            <View className="flex-1">
              <Text className="text-base font-medium text-gray-900">{personName(person)}</Text>
              <Text className="text-sm text-gray-500 mt-0.5">{personRole(person.role)}</Text>
            </View>
            <View className={`w-6 h-6 rounded border items-center justify-center ${checked ? 'bg-brand-700 border-brand-700' : 'bg-white border-gray-300'}`}>
              {checked && <Text className="text-white text-sm font-bold">✓</Text>}
            </View>
          </TouchableOpacity>
        );
      })}
    </ListGroup>
  );
}
