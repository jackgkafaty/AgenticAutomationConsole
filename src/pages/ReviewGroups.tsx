import { Badge } from '../components/ui/Feedback';
import { plural } from '../lib/format';
import { groupForReview, type InventoryItem } from '../lib/inventory';
import styles from './pages.module.scss';

/** Repositories named for each group; the rest are counted. */
const REPOSITORIES_NAMED = 6;

/** The selection grouped by name and type, so even hundreds of automations review in a few lines. */
export function ReviewGroups({ items, label }: { items: readonly InventoryItem[]; label: string }) {
  return (
    <ul className={styles.listOptions} aria-label={label}>
      {groupForReview(items).map((group) => {
        const where =
          group.count === group.repositories.length
            ? `In ${plural(group.count, 'repository', 'repositories')}`
            : `${plural(group.count, 'automation')} in ${plural(group.repositories.length, 'repository', 'repositories')}`;
        const unnamed = group.repositories.length - REPOSITORIES_NAMED;
        return (
          <li key={group.key} className={styles.listEntry}>
            <span className={styles.listOptionTitle}>
              {group.name}
              <Badge>{group.type === 'shared' ? 'Shared' : 'Personal'}</Badge>
            </span>
            <span className={styles.listOptionMeta}>
              {where}: {group.repositories.slice(0, REPOSITORIES_NAMED).join(', ')}
              {unnamed > 0 ? ` and ${unnamed.toLocaleString()} more` : ''}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
