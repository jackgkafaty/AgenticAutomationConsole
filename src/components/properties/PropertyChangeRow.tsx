import { XIcon } from '@primer/octicons-react';
import type { CustomPropertyDefinition, Repository } from '../../api/types';
import {
  assignmentError,
  changeAssignment,
  changeChoices,
  describeCurrent,
  emptyDraft,
  KEEP_VALUE,
  type PropertyChange,
  TYPED_VALUE,
  VALUE_TYPE_LABELS,
} from '../../lib/customProperties';
import { cx } from '../../lib/format';
import { Button } from '../ui/Button';
import { Dropdown } from '../ui/Dropdown';
import { Badge } from '../ui/Feedback';
import styles from './Properties.module.scss';
import { ValueInput } from './ValueInput';

/**
 * One property's new value: its name and type, what the repositories hold now, and the choice of value. `keep` offers
 * No change, for a list of every property; `onRemove` adds a button to drop it, for a list of chosen ones.
 */
export function PropertyChangeRow({
  definition,
  change,
  repos,
  keep,
  onChange,
  onRemove,
}: {
  definition: CustomPropertyDefinition;
  change: PropertyChange;
  repos: readonly Repository[];
  keep: boolean;
  onChange: (change: PropertyChange) => void;
  onRemove?: () => void;
}) {
  const name = definition.property_name;
  const assignment = changeAssignment(definition, change);
  const error = assignment ? assignmentError(definition, assignment.value) : null;
  // A typed value isn't flagged until something is typed, so choosing "Enter a value…" isn't met with an error.
  const showError = error !== null && change.choice === TYPED_VALUE && change.draft.length > 0;
  return (
    <li className={cx(styles.changeRow, keep && change.choice !== KEEP_VALUE && styles.changeRowActive)}>
      <div className={styles.changeInfo}>
        <span className={styles.changeName}>
          {name}
          {definition.required ? <Badge>Required</Badge> : null}
        </span>
        <span className={styles.changeMeta}>
          {VALUE_TYPE_LABELS[definition.value_type]} · {describeCurrent(definition, repos)}
        </span>
      </div>
      <div className={styles.changeControl}>
        <Dropdown
          aria-label={`New value for ${name}`}
          options={changeChoices(definition, keep)}
          value={change.choice}
          onChange={(choice) => onChange({ ...change, choice })}
        />
        {change.choice === TYPED_VALUE ? (
          <ValueInput
            definition={definition}
            draft={change.draft.length > 0 || definition.value_type !== 'multi_select' ? change.draft : emptyDraft(definition)}
            label={`Value for ${name}`}
            onChange={(draft) => onChange({ ...change, draft })}
          />
        ) : null}
        {showError ? <p className={styles.fieldError}>{error}</p> : null}
      </div>
      {onRemove ? (
        <Button
          size="sm"
          variant="ghost"
          iconOnly
          className={styles.changeRemove}
          aria-label={`Don’t set ${name}`}
          title="Remove"
          icon={<XIcon size={16} />}
          onClick={onRemove}
        />
      ) : null}
    </li>
  );
}
