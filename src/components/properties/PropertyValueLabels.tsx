import type { CustomPropertyDefinition, Repository } from '../../api/types';
import { currentValue } from '../../lib/customProperties';
import styles from './Properties.module.scss';

/** One property's value on a repository, as labels in the property's color, like the Visibility label beside it. */
export function PropertyValueLabels({
  repo,
  definition,
  color,
}: {
  repo: Repository;
  definition: CustomPropertyDefinition;
  color: number;
}) {
  const value = currentValue(repo, definition.property_name);
  const values = value === null ? [] : Array.isArray(value) ? value : [value];
  if (values.length === 0) return <span className={styles.noValue} aria-label="Not set">—</span>;
  return (
    <span className={styles.labels}>
      {values.map((entry) => (
        <span key={entry} className={styles.valueLabel} data-color={color} title={`${definition.property_name}: ${entry}`}>
          {entry}
        </span>
      ))}
    </span>
  );
}
