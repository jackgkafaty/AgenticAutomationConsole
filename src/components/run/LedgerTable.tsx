import { type ReactNode, useMemo, useState } from 'react';
import { Segmented } from '../ui/Form';
import { Pagination } from '../ui/Layout';
import styles from './Run.module.scss';

const PAGE_SIZE = 50;

export interface LedgerRow {
  key: string;
  repo: string;
  href?: string;
  group: string;
  status: ReactNode;
  detail?: ReactNode;
  meta?: string;
  /** A control for this row, such as a button that opens what it started. */
  action?: ReactNode;
}

/** Per-repository outcome table with group filters and 50-row pages. */
export function LedgerTable({
  title,
  rows,
  groups,
  actions,
}: {
  title: string;
  rows: LedgerRow[];
  groups: { value: string; label: string }[];
  actions?: ReactNode;
}) {
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);

  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const row of rows) result.set(row.group, (result.get(row.group) ?? 0) + 1);
    return result;
  }, [rows]);

  const options = [
    { value: 'all', label: 'All', count: rows.length },
    ...groups.filter((group) => counts.has(group.value)).map((group) => ({ ...group, count: counts.get(group.value) ?? 0 })),
  ];
  const activeFilter = options.some((option) => option.value === filter) ? filter : 'all';
  const visible = activeFilter === 'all' ? rows : rows.filter((row) => row.group === activeFilter);
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageRows = visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const withActions = rows.some((row) => row.action);

  return (
    <section className={styles.ledger} aria-label={title}>
      <header className={styles.ledgerHeader}>
        <h2 className={styles.ledgerTitle}>{title}</h2>
        <Segmented
          label={`Filter ${title.toLowerCase()}`}
          value={activeFilter}
          options={options}
          onChange={(value) => {
            setFilter(value);
            setPage(1);
          }}
        />
        {actions}
      </header>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Repository</th>
              <th scope="col">Status</th>
              <th scope="col">Details</th>
              {withActions ? (
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {pageRows.map((row) => (
              <tr key={row.key}>
                <td className={styles.repoColumn}>
                  {row.href ? (
                    <a href={row.href} target="_blank" rel="noopener noreferrer">
                      {row.repo}
                    </a>
                  ) : (
                    row.repo
                  )}
                </td>
                <td className={styles.statusColumn}>{row.status}</td>
                <td className={styles.detail}>
                  {row.detail}
                  {row.meta ? <span className={styles.meta}>{row.meta}</span> : null}
                </td>
                {withActions ? <td className={styles.actionColumn}>{row.action}</td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pagination page={currentPage} pageCount={pageCount} total={visible.length} pageSize={PAGE_SIZE} noun="repositories" onChange={setPage} />
    </section>
  );
}
