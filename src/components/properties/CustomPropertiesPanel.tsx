import { PlusIcon } from '@primer/octicons-react';
import type { ReactNode } from 'react';
import type { CustomPropertyDefinition, Repository } from '../../api/types';
import { initialChange, lacksPropertyScope, type PropertyEntry, VALUE_TYPE_LABELS } from '../../lib/customProperties';
import { useSession } from '../../state/session';
import { Dropdown } from '../ui/Dropdown';
import { Panel } from '../ui/Layout';
import { PropertyAccessNotice } from './PropertyAccessNotice';
import { PropertyChangeRow } from './PropertyChangeRow';
import styles from './Properties.module.scss';

/** Chooses custom property values to set on the repositories a deploy reaches, one property at a time. */
export function CustomPropertiesPanel({
  definitions,
  repos,
  entries,
  onChange,
  description,
}: {
  definitions: readonly CustomPropertyDefinition[];
  /** The repositories the values would go to, to say what they hold now. */
  repos: readonly Repository[];
  entries: readonly PropertyEntry[];
  onChange: (entries: PropertyEntry[]) => void;
  description: ReactNode;
}) {
  const { session, properties } = useSession();
  const readOnly = lacksPropertyScope(session.oauthScopes);
  const byName = new Map(definitions.map((definition) => [definition.property_name, definition]));
  const remaining = definitions.filter((definition) => !entries.some((entry) => entry.name === definition.property_name));

  return (
    <Panel title="Custom properties" description={description}>
      {properties.schema.status === 'loading' ? <p className={styles.muted}>Loading the organization’s custom properties…</p> : null}
      {properties.schema.status !== 'loading' && definitions.length === 0 ? (
        <p className={styles.muted}>{session.org.login} has no custom properties yet. Create them under Customizations.</p>
      ) : null}
      {readOnly && definitions.length > 0 ? <PropertyAccessNotice /> : null}
      {entries.length > 0 ? (
        <ul className={styles.changeList}>
          {entries.map((entry) => {
            const definition = byName.get(entry.name);
            if (!definition) return null;
            return (
              <PropertyChangeRow
                key={entry.name}
                definition={definition}
                change={entry.change}
                repos={repos}
                keep={false}
                onChange={(change) => onChange(entries.map((other) => (other.name === entry.name ? { ...other, change } : other)))}
                onRemove={() => onChange(entries.filter((other) => other.name !== entry.name))}
              />
            );
          })}
        </ul>
      ) : null}
      {!readOnly && remaining.length > 0 ? (
        <div className={styles.addRow}>
          <Dropdown
            variant="button"
            icon={<PlusIcon size={16} />}
            placeholder={entries.length > 0 ? 'Add another property' : 'Add a property'}
            aria-label="Add a custom property to set"
            title="Custom properties"
            options={remaining.map((definition) => ({
              value: definition.property_name,
              label: definition.property_name,
              description: VALUE_TYPE_LABELS[definition.value_type],
            }))}
            value=""
            menuWidth={280}
            onChange={(name) => {
              const definition = byName.get(name);
              if (definition) onChange([...entries, { name, change: initialChange(definition, false) }]);
            }}
          />
        </div>
      ) : null}
    </Panel>
  );
}
