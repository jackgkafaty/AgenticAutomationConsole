import { LinkExternalIcon, SearchIcon } from '@primer/octicons-react';
import { useState } from 'react';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Feedback';
import { SearchInput } from '../../components/ui/Form';
import { Pagination } from '../../components/ui/Layout';
import { cx, plural, relativeTime } from '../../lib/format';
import styles from '../pages.module.scss';
import type { DeletePlanRow } from './plan';

const PAGE_SIZE = 50;

/** Repositories where GitHub returned the automation. Every match that can be deleted starts selected. */
export function MatchList({
  rows,
  excluded,
  onExcludedChange,
}: {
  rows: DeletePlanRow[];
  /** Automation IDs the person cleared; everything else that can be deleted is selected. */
  excluded: ReadonlySet<string>;
  onExcludedChange: (next: Set<string>) => void;
}) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const needle = query.trim().toLowerCase();
  const visible = needle ? rows.filter((row) => row.repo.full_name.toLowerCase().includes(needle)) : rows;
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageRows = visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const deletableIds = rows.flatMap((row) => (row.action === 'delete' && row.automation ? [row.automation.id] : []));
  const selectedCount = deletableIds.filter((id) => !excluded.has(id)).length;

  const toggle = (id: string, on: boolean) => {
    const next = new Set(excluded);
    if (on) next.delete(id);
    else next.add(id);
    onExcludedChange(next);
  };

  return (
    <section className={styles.inventory} aria-label="Repositories with this automation">
      <div className={styles.inventoryToolbar}>
        <SearchInput
          icon={<SearchIcon size={16} />}
          type="search"
          value={query}
          placeholder="Filter repositories"
          aria-label="Filter matching repositories"
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(1);
          }}
        />
        <div className={styles.selectionBar}>
          <span aria-live="polite">
            {selectedCount.toLocaleString()} of {plural(deletableIds.length, 'match', 'matches')} selected
          </span>
          <Button size="sm" variant="secondary" disabled={selectedCount === deletableIds.length} onClick={() => onExcludedChange(new Set())}>
            Select all
          </Button>
          <Button size="sm" variant="ghost" disabled={selectedCount === 0} onClick={() => onExcludedChange(new Set(deletableIds))}>
            Clear
          </Button>
        </div>
      </div>

      {visible.length === 0 ? (
        <p className={styles.muted}>No matching repository has that name.</p>
      ) : (
        <ul className={styles.listOptions} aria-label="Matching repositories">
          {pageRows.map(({ repo, action, automation, detail }) => {
            const id = action === 'delete' ? automation?.id : undefined;
            const checked = id !== undefined && !excluded.has(id);
            return (
              <li key={repo.full_name}>
                <label className={cx(styles.listOption, checked && styles.listOptionSelected, id === undefined && styles.listOptionDisabled)}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={id === undefined}
                    onChange={(event) => {
                      if (id !== undefined) toggle(id, event.target.checked);
                    }}
                  />
                  <span>
                    <span className={styles.listOptionTitle}>
                      {repo.full_name}
                      <a
                        className={styles.repoLink}
                        href={repo.html_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open ${repo.full_name} on GitHub`}
                      >
                        <LinkExternalIcon size={12} />
                      </a>
                      {action === 'ambiguous' ? <Badge tone="warning">Multiple matches</Badge> : null}
                      {action === 'blocked' ? <Badge tone="warning">Can’t delete</Badge> : null}
                      {automation ? automation.enabled === false ? <Badge>Turned off</Badge> : <Badge tone="success">Enabled</Badge> : null}
                    </span>
                    <span className={styles.listOptionMeta}>
                      {id !== undefined
                        ? `Automation ID ${id}${automation?.updated_at ? ` · updated ${relativeTime(automation.updated_at)}` : ''}`
                        : detail}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}

      {visible.length > PAGE_SIZE ? (
        <Pagination
          page={currentPage}
          pageCount={pageCount}
          total={visible.length}
          pageSize={PAGE_SIZE}
          noun="repositories"
          onChange={setPage}
        />
      ) : null}
    </section>
  );
}
