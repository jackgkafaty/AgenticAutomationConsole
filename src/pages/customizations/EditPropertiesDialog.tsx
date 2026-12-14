import { CheckIcon, SearchIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import { PROPERTY_VALUES_BATCH } from '../../api/github';
import type { CustomPropertyDefinition, PropertyAssignment, Repository } from '../../api/types';
import { PropertyChangeRow } from '../../components/properties/PropertyChangeRow';
import propertyStyles from '../../components/properties/Properties.module.scss';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { SearchInput } from '../../components/ui/Form';
import {
  assignmentsValid,
  entryAssignments,
  initialChange,
  type PropertyChange,
  planValueChanges,
  type ValuesPlan,
} from '../../lib/customProperties';
import { plural } from '../../lib/format';
import styles from './customizations.module.scss';

const SEARCH_FROM = 8;

/**
 * Sets custom properties on the chosen repositories, like GitHub's Edit properties dialog: every property starts at No
 * change and shows what the repositories hold now. The footer says how many repositories will change, compared with the
 * values already loaded, so nothing is read again.
 */
export function EditPropertiesDialog({
  open,
  repos,
  definitions,
  focus,
  onClose,
  onApply,
}: {
  open: boolean;
  repos: readonly Repository[];
  definitions: readonly CustomPropertyDefinition[];
  /** A property to list first, such as the one whose Set values button opened the page. */
  focus?: string;
  onClose: () => void;
  onApply: (assignments: PropertyAssignment[], plan: ValuesPlan) => void;
}) {
  const [changes, setChanges] = useState<ReadonlyMap<string, PropertyChange>>(() => new Map());
  const [query, setQuery] = useState('');

  const ordered = useMemo(
    () => [...definitions].sort((a, b) => Number(b.property_name === focus) - Number(a.property_name === focus)),
    [definitions, focus],
  );
  const listed = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? ordered.filter((definition) => definition.property_name.toLowerCase().includes(needle)) : ordered;
  }, [ordered, query]);

  const assignments = useMemo(
    () => entryAssignments([...changes].map(([name, change]) => ({ name, change })), definitions),
    [changes, definitions],
  );
  const valid = assignmentsValid(assignments, definitions);
  const plan = useMemo(() => planValueChanges(repos, assignments, definitions), [repos, assignments, definitions]);
  const requests = Math.ceil(plan.change.length / PROPERTY_VALUES_BATCH);
  const ready = assignments.length > 0 && valid && plan.change.length > 0;

  const reset = () => {
    setChanges(new Map());
    setQuery('');
  };
  const close = () => {
    reset();
    onClose();
  };

  const target = repos.length === 1 && repos[0] ? repos[0].name : plural(repos.length, 'repository', 'repositories');
  const note =
    assignments.length === 0
      ? 'Choose a new value for at least one property.'
      : !valid
        ? 'Enter a valid value for each property you’re changing.'
        : plan.change.length === 0
          ? `${repos.length === 1 ? 'It already has' : 'They already have'} these values.`
          : `${plural(plan.change.length, 'repository', 'repositories')} will change${plan.unchanged.length > 0 ? `, ${plan.unchanged.length.toLocaleString()} already match` : ''} · ${plural(requests, 'request')}`;

  return (
    <Dialog
      open={open}
      size="large"
      title={`Edit properties for ${target}`}
      onClose={close}
      footerNote={note}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            icon={<CheckIcon size={16} />}
            disabled={!ready}
            onClick={() => {
              onApply(assignments, plan);
              reset();
            }}
          >
            {plan.change.length > 0 ? `Apply to ${plural(plan.change.length, 'repository', 'repositories')}` : 'Apply'}
          </Button>
        </>
      }
    >
      <p className={styles.dialogIntro}>Properties you leave at No change keep each repository’s current value.</p>
      {definitions.length >= SEARCH_FROM ? (
        <SearchInput
          icon={<SearchIcon size={16} />}
          type="search"
          aria-label="Search properties"
          placeholder="Search properties"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : null}
      <ul className={propertyStyles.changeList}>
        {listed.map((definition) => (
          <PropertyChangeRow
            key={definition.property_name}
            definition={definition}
            change={changes.get(definition.property_name) ?? initialChange(definition, true)}
            repos={repos}
            keep
            onChange={(change) =>
              setChanges((previous) => new Map(previous).set(definition.property_name, change))
            }
          />
        ))}
      </ul>
      {listed.length === 0 ? <p className={styles.dialogIntro}>No properties match “{query.trim()}”.</p> : null}
    </Dialog>
  );
}
