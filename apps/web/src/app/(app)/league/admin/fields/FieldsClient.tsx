'use client';

import type { JSX } from 'react';
import type { PlayingField } from '@/lib/services/playing-fields/playing-fields';
import { FieldList } from '@/components/fields/FieldList';
import {
  createPlayingFieldAction,
  deactivatePlayingFieldAction,
  updatePlayingFieldAction,
} from './actions';

interface FieldsClientProps {
  leagueId: string;
  isLeagueAdmin: boolean;
  fields: PlayingField[];
}

export function FieldsClient({ leagueId, isLeagueAdmin, fields }: FieldsClientProps): JSX.Element {
  return (
    <FieldList
      fields={fields}
      canEdit={isLeagueAdmin}
      onCreate={(values) => createPlayingFieldAction({ leagueId, ...values })}
      onUpdate={(fieldId, values) => updatePlayingFieldAction({ leagueId, fieldId, ...values })}
      onDeactivate={(fieldId) => deactivatePlayingFieldAction({ leagueId, fieldId })}
    />
  );
}
